// The Chrome worker owns session credentials, publishing and canonical catch-up.
const LC_HOST_CONFIG_KEY = 'lcb.host.config';     // {serviceUrl, characterId}
const LC_HOST_ALARM = 'lc-sync';
const LC_HOST_IDLE_MS = 60000;
const LC_HOST_CODES = new Set([
    'not-configured', 'auth-required', 'revoked', 'retryable', 'rejected', 'offline', 'schema',
    'invalid-return-uri', 'attempt-expired', 'attempt-service-changed', 'invalid-callback', 'sign-in-canceled',
    'auth-scope-changed', 'not-a-member', 'actor-not-granted', 'adapter-not-granted',
    'NOT_CONNECTED', 'ACCOUNT_CHANGED', 'INVALID_SERVICE_URL', 'INVALID_HOST', 'STORAGE_UNAVAILABLE', 'QUEUE_FULL'
]);

function lcHostCode(e) {
    const c = e && (e.code || e.message);
    return LC_HOST_CODES.has(c) ? c : 'error';
}

// The DDB character id in a sheet URL. A routing hint for this browser only:
// it is not proof of anything to the service.
function lcHostSheetCharacterId(url) {
    if (typeof lcSyncIsSheetUrl !== 'function' || !lcSyncIsSheetUrl(url)) return null;
    const m = new URL(url).pathname.match(/\/characters\/(\d{1,20})(?:\/|$)/);
    return m ? m[1] : null;
}

function lcHostIsVttSender(source, sender, registeredFoundry) {
    const url = lcSyncUrl(sender.url), tab = lcSyncUrl(sender.tab.url);
    if (!url || !tab || url.origin !== tab.origin) return false;
    if (source === 'roll20') {
        const editor = /^\/editor\/?$/;
        return url.origin === 'https://app.roll20.net' && editor.test(url.pathname) && editor.test(tab.pathname);
    }
    return source === 'foundry' && registeredFoundry.some(vtt =>
        vtt.id === sender.tab.id && vtt.wb20TrustedOrigin === url.origin);
}

function lcHostCreate(deps) {
    const { chromeApi, clientLib, idb, now = Date.now, fetchImpl, extensionOrigin, runtimeId } = deps;
    const store = idb.store, credentials = idb.credentials;
    let facade = null, facadeUrl = null, ticking = null;
    let latest = null, transition = false, revision = 0, writes = Promise.resolve();

    const readConfig = async () => (await store.get(LC_HOST_CONFIG_KEY)) || { serviceUrl: null, characterId: null };
    const writeConfig = patch => store.transact(LC_HOST_CONFIG_KEY, cur => {
        const next = { serviceUrl: null, characterId: null, ...(cur || {}), ...patch };
        return { next, value: next };
    });
    function serialWrite(run) {
        const job = writes.then(run);
        writes = job.catch(() => {});
        return job;
    }

    async function scope() {
        if (transition) return null;
        const start = revision;
        const [config, credential] = await Promise.all([readConfig(), credentials.get()]);
        const selected = credential?.selected;
        if (transition || start !== revision || !credential?.deviceToken || credential.expiresAt <= now() ||
            !config.serviceUrl || credential.serviceOrigin !== new URL(config.serviceUrl).origin || !config.characterId || !selected?.actorId || !selected.emitterId)
            return null;
        const storageKey = JSON.stringify([credential.serviceOrigin, credential.profileId, credential.deviceId,
            selected.sessionId, selected.emitterId, selected.role, selected.actorId, config.characterId]);
        const key = start + ':' + storageKey;
        return { key, receiptKey: 'lcb.vtt-receipts:' + storageKey, actorId: selected.actorId, characterId: config.characterId };
    }

    async function getFacade() {
        const { serviceUrl } = await readConfig();
        if (!serviceUrl) throw Object.assign(new Error('not-configured'), { code: 'not-configured' });
        if (facade && facadeUrl === serviceUrl) return facade;
        facade = clientLib.create({
            baseUrl: serviceUrl, fetch: fetchImpl, store, credentials, clock: { now },
            returnUri: chromeApi.identity.getRedirectURL('lightcore'),
            reduce: lcSyncReduceShared, timeoutMs: 5000, allowLoopback: deps.allowLoopback === true
        });
        facadeUrl = serviceUrl;
        return facade;
    }

    async function schedule(atMs) {
        if (!chromeApi.alarms) return;
        await chromeApi.alarms.create(LC_HOST_ALARM, { when: Math.max(now() + 1000, atMs) });
    }

    // Single flight across sheets and alarms. A failed pass still leaves a retry scheduled.
    function tick() {
        if (ticking) return ticking;
        ticking = (async () => {
            const before = await scope();
            if (!before) return;
            let next = now() + LC_HOST_IDLE_MS;
            try {
                const f = await getFacade();
                // The read lane can catch up even when the delivery lane is slow.
                const drained = f.drain({ lane: 'session', budgetMs: 8000 }).then(r => {
                    if (r.nextDueAt) next = Math.min(r.nextDueAt, next);
                }).catch(() => {});
                try {
                    let result;
                    for (let page = 0; page < 5; page++) {
                        result = await f.catchUp();
                        if (!result.more) break;
                    }
                    if ((await scope())?.key === before.key) {
                        latest = {
                            key: before.key, time: now(),
                            rolls: (result.shared?.peerRolls || []).filter(roll => roll.subject !== before.actorId)
                        };
                    }
                } catch (error) {
                    if (latest?.key === before.key) latest = null;
                    throw error;
                } finally {
                    await drained;
                }
            } finally {
                if ((await scope())?.key === before.key) await schedule(next);
            }
        })().finally(() => { ticking = null; });
        return ticking;
    }

    function boundTo(sender, binding) {
        return !!binding && lcHostSheetCharacterId(sender.url) === binding.characterId &&
            lcHostSheetCharacterId(sender.tab.url) === binding.characterId;
    }

    async function read(sender) {
        const binding = await scope();
        if (!boundTo(sender, binding)) return { ok: true, active: false };
        if (latest?.key !== binding.key || now() - latest.time >= 5000) {
            // Respond from the fresh authenticated view only. Never return an old account's feed.
            try { await tick(); }
            catch (_) { return { ok: true, active: true, available: false }; }
        }
        const receipts = new Set(await store.get(binding.receiptKey) || []);
        if ((await scope())?.key !== binding.key) return { ok: true, active: false };
        const available = latest?.key === binding.key && now() - latest.time < 15000;
        const rolls = available ? latest.rolls.filter(roll => !receipts.has(roll.rollId)) : [];
        return { ok: true, active: true, available, rolls };
    }

    async function recordVttReceipt(request, sender) {
        const id = lcSyncVttRollId(request.rollId);
        if (!id || sender?.id !== runtimeId || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) ||
            !deps.isVttSender?.(request.source, sender)) return { ok: false, code: 'invalid-vtt-receipt' };
        const binding = await scope();
        if (!binding) return { ok: true, active: false };
        await store.transact(binding.receiptKey, old => {
            const receipts = Array.isArray(old) ? old : [];
            if (receipts.includes(id)) return { next: receipts, value: null };
            return { next: [...receipts.slice(-1023), id], value: null };
        });
        return { ok: true, active: true };
    }

    function observe(request, sender) {
        return serialWrite(async () => {
            const binding = await scope();
            if (!boundTo(sender, binding)) return { ok: false, code: 'sheet-not-bound' };
            const input = request.fact.input;
            const projected = lcSyncProjectRoll(input);
            if (projected.error) return { ok: false, code: projected.error, local: true };
            const stamp = Date.parse(input.occurredAt);
            if (!Number.isFinite(stamp) || Math.abs(stamp - now()) > 300000)
                return { ok: false, code: 'invalid-roll-time' };

            const p = projected.fact;
            const f = await getFacade();
            await f.enqueue({
                lane: 'session', eventId: 'lcb:' + p.operationId, kind: p.kind,
                occurredAt: new Date(stamp).toISOString(), audience: p.audience, actorId: binding.actorId, payload: p.payload
            });
            await schedule(now() + 30000);
            tick().catch(() => {});
            return { ok: true, queued: true };
        });
    }

    async function control(request) {
        switch (request.action) {
            case 'lc-sync-status': {
                const config = await readConfig();
                if (!config.serviceUrl) return { ok: true, configured: false };
                const f = await getFacade();
                const st = await f.status();
                return {
                    ok: true, configured: true, serviceUrl: config.serviceUrl, characterId: config.characterId,
                    signedIn: st.signedIn, sessionId: st.sessionId, actorId: st.actorId,
                    lanes: st.lanes
                };
            }
            case 'lc-sync-connect': {
                const serviceUrl = String(request.serviceUrl || '');
                // Validate before saving: the client refuses anything but https:// origin URLs.
                clientLib.create({ baseUrl: serviceUrl, fetch: fetchImpl, store, credentials, allowLoopback: deps.allowLoopback === true });
                const before = await readConfig();
                if (before.serviceUrl && before.serviceUrl !== new URL(serviceUrl).origin + '/') {
                    await (await getFacade()).signOut();
                    await writeConfig({ characterId: null });
                }
                await writeConfig({ serviceUrl: new URL(serviceUrl).origin + '/' });
                const f = await getFacade();
                const begun = await f.beginSignIn();
                const callbackUrl = await chromeApi.identity.launchWebAuthFlow({ url: begun.authorizeUrl, interactive: true });
                if (typeof callbackUrl !== 'string') return { ok: false, code: 'sign-in-canceled' };
                const done = await f.completeSignIn({ attemptId: begun.attemptId, callbackUrl });
                return { ok: true, displayName: done.profile && done.profile.displayName || null };
            }
            case 'lc-sync-disconnect': {
                const f = await getFacade().catch(() => null);
                if (f) await f.signOut();
                await writeConfig({ characterId: null });
                if (chromeApi.alarms) await chromeApi.alarms.clear(LC_HOST_ALARM);
                return { ok: true };
            }
            case 'lc-sync-sessions': {
                const list = await (await getFacade()).listSessions();
                return {
                    ok: true, sessions: list.map(s => ({
                        sessionId: s.sessionId, name: typeof s.name === 'string' ? s.name.slice(0, 80) : null,
                        role: s.role, controls: Array.isArray(s.controls) ? s.controls.slice(0, 20) : []
                    }))
                };
            }
            case 'lc-sync-join': {
                await (await getFacade()).joinSession(String(request.inviteCode || '').slice(0, 64));
                return { ok: true };
            }
            case 'lc-sync-select': {
                const characterId = String(request.characterId || '');
                if (!/^\d{1,20}$/.test(characterId)) return { ok: false, code: 'character-required' };
                const f = await getFacade();
                const sessionId = String(request.sessionId || ''), actorId = String(request.actorId || '');
                const member = (await f.listSessions()).find(session => session.sessionId === sessionId);
                if (!member?.controls?.includes(actorId)) return { ok: false, code: 'actor-not-granted' };
                await writeConfig({ characterId: null });
                await f.enroll(sessionId);
                await f.selectActor(actorId);
                await writeConfig({ characterId });
                return { ok: true };
            }
        }
        return { ok: false, code: 'not-sync-action' };
    }

    // Returns true when the message belongs to sync (and a response will follow).
    function handle(request, sender, sendResponse) {
        const action = request && request.action;
        if (typeof action !== 'string' || !action.startsWith('lc-sync-')) return false;
        if (action === 'lc-sync-vtt-seen') {
            recordVttReceipt(request, sender).then(sendResponse, () => sendResponse({ ok: false, code: 'error' }));
            return true;
        }
        const verdict = lcSyncClassifySender(request, sender, runtimeId, extensionOrigin);
        if (!verdict.ok) { sendResponse({ ok: false, code: verdict.reason }); return true; }
        const changesBinding = ['lc-sync-connect', 'lc-sync-disconnect', 'lc-sync-select'].includes(action);
        const run = changesBinding ? serialWrite(async () => {
            transition = true;
            revision++;
            latest = null;
            try { return await control(request); }
            finally {
                transition = false;
                if (await scope()) {
                    await schedule(now() + LC_HOST_IDLE_MS);
                    tick().catch(() => {});
                }
            }
        }) : verdict.role === 'control' ? control(request)
            : action === LC_SYNC_READ_ACTION ? read(sender) : observe(request, sender);
        run.then(r => sendResponse(r), e => sendResponse({ ok: false, code: lcHostCode(e) }));
        return true;
    }

    return { handle, tick, observe, control, readConfig };
}

// Install only inside the extension's background worker.
let lcSyncHost = null;
if (typeof importScripts === 'function' && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id &&
    typeof LightCoreSessionClient !== 'undefined' && typeof lcIdbCreate === 'function') {
    lcSyncHost = lcHostCreate({
        chromeApi: chrome, clientLib: LightCoreSessionClient, idb: lcIdbCreate(),
        fetchImpl: (...a) => fetch(...a), runtimeId: chrome.runtime.id,
        isVttSender: (source, sender) => lcHostIsVttSender(source, sender, fvtt_tabs),
        extensionOrigin: new URL(chrome.runtime.getURL('/')).protocol + '//' + new URL(chrome.runtime.getURL('/')).host
    });
    chrome.alarms.onAlarm.addListener(a => { if (a.name === LC_HOST_ALARM) lcSyncHost.tick().catch(() => {}); });
    chrome.runtime.onStartup.addListener(() => lcSyncHost.tick().catch(() => {}));
}
function lcSyncHostHandle(request, sender, sendResponse) {
    return lcSyncHost ? lcSyncHost.handle(request, sender, sendResponse) : false;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { lcHostCreate, lcHostSheetCharacterId, LC_HOST_ALARM };
