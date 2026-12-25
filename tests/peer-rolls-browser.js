// Composed test for the Discord peer-roll feed. Everything here is real except Discord and the browser shell:
//   real Chrome (headless, disposable) IndexedDB  <- src/lightcore/sync-idb.js
//   real host/router/projection                    <- src/lightcore/sync-host.js + sync-native.js
//   real client (Ian, frozen)                      <- vendor/lightcore-session-client/client.js
//   real service + store + pinned core (Discord Mira) run in this Node process; the page reaches
//   it through a fetch bridge (no socket). Discord channels and the OAuth provider are fakes.
// Two players use two separate browser contexts (separate IndexedDB). Fictional data only.
// Does NOT prove: the extension origin, chrome.identity, the real MV3 worker lifecycle, real Discord.
const { chromium } = require(process.env.WB20_PLAYWRIGHT || 'playwright');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const APP = process.env.LC_SERVICE_DIR;
if (!APP) throw new Error('Set LC_SERVICE_DIR to the Mira Discord App source directory.');
const CORE = path.join(APP, 'vendor/lightcore-session-core-pin-20261115-6bc1');
const { createSessionStore, snowflakeAt } = require(path.join(APP, 'lc-session.js'));
const { createLcService, s256 } = require(path.join(APP, 'lc-service.js'));
const { load, runSequence } = require(path.join(APP, 'tools/lc-session-sequence.js'));
const { core, fx } = load(CORE);
const ROOT = path.join(__dirname, '..');
const SRC = ['vendor/lightcore-session-client/client.js', 'src/lightcore/sync-vtt.js', 'src/lightcore/sync-native.js', 'src/lightcore/sync-idb.js', 'src/lightcore/sync-host.js']
    .map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n;\n');

const VTT = fs.readFileSync(path.join(ROOT, 'src/lightcore/sync-vtt.js'), 'utf8');
const SHEET = fs.readFileSync(path.join(ROOT, 'src/lightcore/sync-sheet.js'), 'utf8');
const RENDERER = fs.readFileSync(path.join(ROOT, 'src/common/roll_renderer.js'), 'utf8');
const SID = fx.config.sessionId, BASE = 'https://lcs.example.invalid/';
const CALLBACK = BASE + 'v1/auth/callback', RETURN = 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/lightcore';
const USERS = { a: { id: '100000000000000001' }, b: { id: '100000000000000002' } };

function fakeDiscord() {
    let n = 0n; const ch = {};
    return {
        writerId: 'MIRA', ch,
        async post(c, m) { const id = String(BigInt(snowflakeAt(Date.now())) + (++n)); (ch[c] ||= []).push({ id, authorId: 'MIRA', content: m.content, attachments: [{ filename: m.fileName, body: m.file }] }); return { ok: true, id }; },
        async history(c, { after = '0' } = {}) { return (ch[c] || []).filter(m => BigInt(m.id) > BigInt(after)); },
        async download(a) { return a.body; }
    };
}
// Same contract as Discord: authorize URL on discord.com with scope=identify; codes single use and PKCE-bound.
function fakeOAuth() {
    const pending = new Map();
    return {
        authorizeUrl({ state, redirectUri, codeChallenge }) {
            const u = new URL('https://discord.com/oauth2/authorize');
            for (const [k, v] of Object.entries({ scope: 'identify', state, redirect_uri: redirectUri, code_challenge: codeChallenge })) u.searchParams.set(k, v);
            return u.toString();
        },
        approve(authorizeUrl, user) { const u = new URL(authorizeUrl), code = 'code-' + crypto.randomBytes(6).toString('hex'); pending.set(code, { user, challenge: u.searchParams.get('code_challenge'), redirectUri: u.searchParams.get('redirect_uri') }); return code; },
        async exchange({ code, redirectUri, codeVerifier }) { const p = pending.get(code); pending.delete(code); if (!p || p.redirectUri !== redirectUri || s256(codeVerifier) !== p.challenge) throw Object.assign(new Error('bad grant'), { code: 'invalid_grant' }); return 'discord-access-' + p.user.id; },
        async identify(tok) { const id = tok.replace('discord-access-', ''); return { id, username: 'user' + id.slice(-3), global_name: 'Player ' + id.slice(-3) }; }
    };
}

const results = [];
const test = async (name, fn) => {
    try { await fn(); results.push(true); console.log('PASS ' + name); }
    catch (error) { results.push(false); console.error('FAIL ' + name, error); }
};

(async () => {
    const db = new DatabaseSync(':memory:'), d = fakeDiscord();
    const configs = { [SID]: JSON.parse(JSON.stringify(fx.config)) }, emitters = JSON.parse(JSON.stringify(fx.emitters));
    const store = createSessionStore({ db, discord: d, routes: { sessions: { [SID]: { tableChannelId: 'T', gmChannelId: 'G' } } }, emitters, configs, core, now: Date.now });
    const oauth = fakeOAuth();
    const svc = createLcService({ db, store, configs, emitters, oauth, now: Date.now, callbackUrl: CALLBACK, allowedReturnUris: [RETURN], log: () => {} });
    runSequence({ core, fx }, (e, who) => store.submit(e, who)); await store.flush({ maxPosts: 100 });
    const offline = { a: false, b: false }, dropAck = { a: false, b: false }, userOf = { a: USERS.a, b: USERS.b };
    const requests = [];

    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    const errors = [];
    async function player(label) {
        const context = await browser.newContext();
        await context.exposeBinding('svcFetch', async (_src, method, url, headers, body) => {
            if (offline[label]) throw new Error('offline');
            const u = new URL(url); if (u.origin + '/' !== BASE) throw new Error('wrong host');
            requests.push({ label, method, path: u.pathname, auth: !!headers.Authorization });
            const r = await svc.handle({ method, url: u.pathname + u.search, headers: Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v])), body });
            if (dropAck[label] && method === 'POST' && /\/events/.test(u.pathname)) { dropAck[label] = false; throw new Error('connection reset after accept'); }
            return { status: r.status, headers: r.headers || {}, text: JSON.stringify(r.body === undefined ? {} : r.body) };
        });
        // Stand-in for chrome.identity.launchWebAuthFlow: the user approves at Discord, Discord
        // redirects to the service callback, which redirects to the extension return URI.
        await context.exposeBinding('authFlow', async (_src, authorizeUrl) => {
            const st = new URL(authorizeUrl).searchParams.get('state');
            const r = await svc.handle({ method: 'GET', url: '/v1/auth/callback?code=' + oauth.approve(authorizeUrl, userOf[label]) + '&state=' + st, headers: {} });
            return r.headers.location;
        });
        await context.route('https://lcb.test/**', r => r.fulfill({ contentType: 'text/html', body: `<!doctype html><script>${SRC}</script><script>
            window.alarms = [];
            window.boot = () => {
                window.idb = lcIdbCreate({ name: 'lc-${label}' });
                window.host = lcHostCreate({
                    chromeApi: { identity: { getRedirectURL: p => ${JSON.stringify(RETURN.replace('/lightcore', '/'))} + p,
                                             launchWebAuthFlow: ({ url }) => authFlow(url) },
                                 alarms: { create: (n, o) => { alarms.push(['create', n]); }, clear: n => { alarms.push(['clear', n]); } } },
                    now: () => Date.now() + (window.skew || 0),
                    clientLib: LightCoreSessionClient, idb, runtimeId: 'RID', extensionOrigin: 'chrome-extension://rid',
                    isVttSender: (source, sender) => lcHostIsVttSender(source, sender, [{ id: 7, wb20TrustedOrigin: 'https://foundry.test' }]),
                    fetchImpl: async (url, init) => { const r = await svcFetch(init.method, url, init.headers, init.body);
                        return { ok: r.status >= 200 && r.status < 300, status: r.status, headers: { get: k => r.headers[k.toLowerCase()] ?? null }, text: async () => r.text }; }
                });
            };
            window.send = (req, sender) => new Promise(res => { if (!host.handle(req, sender, res)) res({ unhandled: true }); });
            window.CONTROL = { id: 'RID', url: 'chrome-extension://rid/options.html' };
            window.sheet = (charId, tabId, extra = {}) => ({ id: 'RID', url: 'https://www.dndbeyond.com/characters/' + charId, tab: { id: tabId, url: 'https://www.dndbeyond.com/characters/' + charId }, frameId: 0, ...extra });
            boot();
        </script>` }));
        const page = await context.newPage();
        const character = label === 'a' ? '111' : '222';
        if (label === 'b' || label === 'a') {
            await context.route('https://www.dndbeyond.com/characters/**', route => route.fulfill({
                contentType: 'text/html', body: '<main><h1>Campaign ' + label.toUpperCase() + '</h1></main>'
            }));
        }
        await context.exposeBinding('workerRequest', (_src, message, url) =>
            page.evaluate(([m, u]) => send(m, { ...sheet('0', 7), url: u, tab: { id: 7, url: u } }), [message, url]));
        const game = await context.newPage();
        game.on('pageerror', e => errors.push(label + ' sheet: ' + e));
        await game.addInitScript(() => {
            chrome.runtime = {
                id: 'RID', getManifest: () => ({ manifest_version: 3 }),
                sendMessage: (message, done) => workerRequest(message, location.href).then(done)
            };
        });
        page.on('pageerror', e => errors.push(label + ': ' + e));
        await page.goto('https://lcb.test/');
        return { label, context, page, game, character, ev: (fn, arg) => page.evaluate(fn, arg) };
    }
    const tick = p => p.ev(() => host.tick());
    const pump = async (...ps) => { for (const p of ps) await tick(p); await store.flush({ maxPosts: 100 }); for (const p of ps) await tick(p); };
    const roll = (op, extra = {}) => ({ action: 'lc-sync-observe', fact: { kind: 'roll.resolved', input: {
        operationId: op, occurredAt: new Date().toISOString(), whisper: 0, title: 'Longsword', actorLabel: 'Ash',
        attackRolls: [{ total: 17, formula: '1d20+5', parts: [] }], damageRolls: [['Slashing', { total: 9, formula: '1d8+3', parts: [] }, 0]],
        totalDamages: { Damage: { total: 9, formula: '1d8+3', parts: [] } }, ...extra } } });
    const storedIds = () => store.rows(SID).map(r => r.eventId || r.envelope?.eventId).filter(Boolean);

    const A = await player('a'), B = await player('b');
    const invA = svc.createInvite({ sessionId: SID, role: 'player', controls: ['a-ash'], createdBy: 'operator' }).inviteCode;
    const invB = svc.createInvite({ sessionId: SID, role: 'player', controls: ['a-brook'], createdBy: 'operator' }).inviteCode;

    await test('1 Connect: Discord sign-in through the real client; credentials only in the worker IndexedDB', async () => {
        for (const [p, inv, actor, ch] of [[A, invA, 'a-ash', '111'], [B, invB, 'a-brook', '222']]) {
            const c = await p.ev(() => send({ action: 'lc-sync-connect', serviceUrl: 'https://lcs.example.invalid/' }, CONTROL));
            assert.equal(c.ok, true, JSON.stringify(c));
            assert.equal((await p.ev(i => send({ action: 'lc-sync-join', inviteCode: i }, CONTROL), inv)).ok, true);
            const list = await p.ev(() => send({ action: 'lc-sync-sessions' }, CONTROL));
            assert.deepEqual(list.sessions.map(s => s.sessionId), [SID]);
            const sel = await p.ev(([sid, a, c2]) => send({ action: 'lc-sync-select', sessionId: sid, actorId: a, characterId: c2 }, CONTROL), [SID, actor, ch]);
            assert.equal(sel.ok, true, JSON.stringify(sel));
            const st = await p.ev(() => send({ action: 'lc-sync-status' }, CONTROL));
            assert.equal(st.signedIn, true); assert.equal(st.actorId, actor); assert.equal(st.characterId, ch);
            const leaked = await p.ev(() => JSON.stringify(localStorage) + JSON.stringify(Object.keys(sessionStorage)));
            assert.ok(!/lcd_/.test(leaked), 'no device token in page storage');
            const cred = await p.ev(() => idb.credentials.get());
            assert.match(cred.deviceToken, /^lcd_/); assert.equal(cred.selected.actorId, actor);
        }
    });

    await test('2 Two DDB sheets open: only the locally bound sheet publishes, as the granted actor', async () => {
        const before = storedIds().length;
        const bound = await A.ev(r => send(r, sheet('111', 7)), roll('op-bound-1'));
        const other = await A.ev(r => send(r, sheet('999', 8)), roll('op-other-1'));
        const framed = await A.ev(r => send(r, sheet('111', 7, { frameId: 3 })), roll('op-frame-1'));
        const mixed = await A.ev(r => send(r, { ...sheet('111', 7), url: 'https://www.dndbeyond.com/characters/999' }), roll('op-mixed-1'));
        assert.deepEqual([bound.ok, other.code, framed.code, mixed.code], [true, 'sheet-not-bound', 'observe-requires-top-frame', 'sheet-not-bound']);
        await pump(A);
        const ids = storedIds();
        assert.equal(ids.length, before + 1); assert.ok(ids.includes('lcb:op-bound-1'));
        assert.ok(!ids.some(i => /op-other|op-frame|op-mixed/.test(i)));
        const row = store.rows(SID).find(r => (r.eventId || r.envelope?.eventId) === 'lcb:op-bound-1');
        const env = JSON.parse(row.record).envelope;
        assert.equal(env.subjectActorId, 'a-ash', 'granted actor, never the DDB id');
        assert.ok(!JSON.stringify(env).includes('111'), 'DDB character id is not sent');
        assert.equal(env.payload.total, undefined, 'no invented headline with damage present');
        assert.equal(env.payload.totalDamages.Damage.total, 9);
    });

    await test('3 Public rolls only; sheet cannot use setup actions or read another binding', async () => {
        const before = storedIds();
        for (const [i, privacy] of [{ whisper: 1 }, { whisper: 2 }, { whisper: 3 }, { whisper: 0, originalWhisper: 1 }].entries()) {
            const response = await A.ev(r => send(r, sheet('111', 7)), roll('op-private-' + i, { ...privacy, privateWrite: true }));
            assert.equal(response.code, 'private-kept-local');
        }
        const ctl = await A.ev(() => send({ action: 'lc-sync-disconnect' }, sheet('111', 7)));
        assert.equal(ctl.code, 'control-requires-extension-page');
        const foreign = await A.ev(() => send({ action: 'lc-sync-status' }, { ...CONTROL, id: 'OTHER' }));
        assert.equal(foreign.code, 'foreign-sender');
        const other = await B.ev(() => send({ action: 'lc-sync-read' }, sheet('111', 8)));
        assert.equal(other.active, false);
        await pump(A);
        assert.deepEqual(storedIds(), before);
    });

    const openGame = async (player, id = player.character) => {
        await player.game.goto('https://www.dndbeyond.com/characters/' + id);
        await player.game.addScriptTag({ content: SHEET });
        await player.game.addScriptTag({ content: `
            const WhisperType = { NO: 0, YES: 1, QUERY: 2, HIDE_NAMES: 3 };
            function getDiscordChannel() { return null; }
            async function postToDiscord(_secret, request) {
                if (request['original-whisper'] !== undefined) request.whisper = request['original-whisper'];
            }
            ${RENDERER}
            const roller = new Beyond20RollRenderer(null, null, { postHTML() {} });
        ` });
    };
    const cards = player => player.game.locator('.wb20-peer-rolls > ol > li');
    const waitFor = (player, name, count) => player.game.waitForFunction(
        ({ name, count }) => [...document.querySelectorAll('.wb20-peer-rolls > ol > li')]
            .filter(row => row.textContent.includes(name)).length === count,
        { name, count }, { timeout: 20000 });
    const resolved = (total, die, mod) => ({
        total, formula: '1d20+' + mod,
        parts: [{ faces: 20, amount: 1, total: die, rolls: [{ roll: die }] }, mod]
    });
    async function render(player, title, whisper, originalWhisper, capture = false) {
        return player.game.evaluate(async ({ title, privacy, die, capture }) => {
            const request = { character: { type: 'Character', name: 'Ash' }, whisper: privacy[0],
                'original-whisper': privacy[1] };
            const roll = { ...die, getTotal: () => die.total, isDiscarded: () => false, isCriticalHit: () => false,
                isCriticalFail: () => false, getTooltip: async () => '', toJSON: () => die };
            let publish;
            const offer = lcSyncOfferRoll;
            lcSyncOfferRoll = (...args) => {
                const pending = offer(...args);
                if (pending) publish = pending;
            };
            try {
                await roller.postDescription(request, title, null, {}, '', [roll]);
                await roller.postDescription(request, title, null, {}, '', [roll]);
                const result = publish ? await publish : null;
                return capture ? { result, id: request['lightcore-peer-roll-id'] || null } : result;
            } finally {
                lcSyncOfferRoll = offer;
            }
        }, { title, privacy: [whisper, originalWhisper], capture, die: resolved(24.2, 17, 7.2) });
    }

    await test('4 Separate DDB campaigns: only Discord-accepted roll appears on the peer sheet', async () => {
        await Promise.all([openGame(A), openGame(B)]);
        assert.equal(await A.game.locator('h1').textContent(), 'Campaign A');
        assert.equal(await B.game.locator('h1').textContent(), 'Campaign B');
        await B.game.locator('.wb20-peer-rolls summary').click();
        await A.game.locator('.wb20-peer-rolls summary').waitFor();
        assert.deepEqual(await render(A, 'Initiative across campaigns', 0), { ok: true, queued: true });
        await tick(A);
        await tick(B);
        await waitFor(B, 'Initiative across campaigns', 0);
        await store.flush({ maxPosts: 100 });
        await tick(B);
        const feed = await B.ev(() => send({ action: 'lc-sync-read' }, sheet('222', 7)));
        assert.ok(feed.rolls?.some(r => r.title === 'Initiative across campaigns'), JSON.stringify({
            feed, states: store.rows(SID).map(r => [r.status, r.eventId, JSON.parse(r.record).envelope.payload?.title]),
            posts: Object.entries(d.ch).map(([key, values]) => [key, values.length])
        }));
        await waitFor(B, 'Initiative across campaigns', 1);
        const card = cards(B).filter({ hasText: 'Initiative across campaigns' });
        assert.match(await card.innerText(), /Ash.*Initiative across campaigns[\s\S]*24\.2 \(17 \+ 7\.2\)/);
        await waitFor(A, 'Initiative across campaigns', 0);
        const query = await A.ev(() => send({ action: 'lc-sync-read' }, sheet('111', 7)));
        assert.equal(query.rolls.some(r => r.title === 'Initiative across campaigns'), false);
    });

    await test('5 Lost acknowledgement and replay give one card; separate equal rolls give two', async () => {
        dropAck.a = true;
        assert.deepEqual(await render(A, 'Equal initiative', 0), { ok: true, queued: true });
        await tick(A);
        await store.flush({ maxPosts: 100 });
        await tick(B);
        await waitFor(B, 'Equal initiative', 1);
        await A.ev(() => { window.skew = 9000; boot(); });
        await pump(A, B);
        await openGame(B);
        await waitFor(B, 'Equal initiative', 1);
        assert.deepEqual(await render(A, 'Equal initiative', 0), { ok: true, queued: true });
        await pump(A, B);
        await waitFor(B, 'Equal initiative', 2);
        const events = store.rows(SID).map(r => JSON.parse(r.record).envelope);
        assert.equal(events.filter(e => e.payload?.title === 'Equal initiative').length, 2);
    });

    await test('6 A private or unresolved roll never leaves the sheet; a GM-only record never renders', async () => {
        const before = requests.length;
        assert.deepEqual(await render(A, 'Private initiative', 1, undefined, true), { result: null, id: null });
        await render(A, 'Unresolved initiative', 2);
        await render(A, 'Hidden initiative', 3);
        assert.deepEqual(await render(A, 'Originally private initiative', 0, 1, true), { result: null, id: null });
        await render(A, 'Mutated private initiative', 1, 0);
        assert.equal(requests.slice(before).some(q => q.label === 'a' && q.method === 'POST' && /\/events/.test(q.path)), false);
        await pump(A, B);
        assert.ok(!store.rows(SID).some(r => /Private initiative|Unresolved initiative|Hidden initiative|Originally private initiative|Mutated private initiative/.test(r.record)));
        // Independent defense in the recipient reducer, even if the service were to hand it a GM-only event.
        const disallowed = await B.ev(() => lcSyncReduceShared(null, {
            kind: 'roll.resolved', emitterId: 'gm', eventId: 'sensitive', subjectActorId: 'a-ash',
            audience: { kind: 'gm' }, payload: { title: 'GM secret', attackRolls: [{ total: 20 }] }
        }));
        assert.deepEqual(disallowed.peerRolls, []);
    });

    async function receipt(player, url, source, id) {
        return player.ev(([url, source, rollId]) => send({ action: 'lc-sync-vtt-seen', source, rollId }, {
            id: 'RID', url, tab: { id: 18, url }, frameId: 0
        }), [url, source, id]);
    }

    await test('7 Roll20 receipt before Discord catch-up suppresses only the exact roll on the receiving sheet', async () => {
        const publicRoll = await render(A, 'Seen in Roll20', 0, undefined, true);
        assert.equal(publicRoll.result.queued, true);
        assert.match(publicRoll.id, /^[a-f0-9-]{36}$/);
        const unrelated = await render(A, 'Same total without receipt', 0, undefined, true);
        assert.notEqual(publicRoll.id, unrelated.id);
        const denied = await receipt(B, 'https://www.dndbeyond.com/characters/222', 'roll20', unrelated.id);
        assert.equal(denied.code, 'invalid-vtt-receipt');

        await B.context.route('https://app.roll20.net/editor/', route => route.fulfill({
            contentType: 'text/html', body: '<div id="textchat"></div>'
        }));
        const vtt = await B.context.newPage();
        await vtt.goto('https://app.roll20.net/editor/');
        await vtt.addScriptTag({ content: VTT });
        await vtt.evaluate(([id, other]) => {
            window.receipts = [];
            const chat = document.getElementById('textchat');
            lcSyncWatchRoll20Chat(chat, (source, rollId) => receipts.push(workerRequest({ action: 'lc-sync-vtt-seen', source, rollId }, location.href)));
            function receive(id, hasRoll) {
                const result = document.createElement('div');
                result.className = 'message';
                const output = lcSyncRoll20Result('[[24.2]]', { request: { whisper: 0, 'lightcore-peer-roll-id': id }, whisper: 0 });
                const anchor = document.createElement('a');
                const linkStart = output.indexOf('(https://app.roll20.net/editor/#lcb-roll-');
                if (linkStart < 0) throw new Error('Missing public roll reference');
                anchor.href = output.slice(linkStart + 1, -1);
                result.append(anchor);
                if (hasRoll) {
                    const inline = document.createElement('span');
                    inline.className = 'inlinerollresult';
                    inline.textContent = '24.2';
                    result.append(inline);
                }
                chat.append(result);
            }
            receive(id, true);
            receive(other, false);
        }, [publicRoll.id, unrelated.id]);
        await vtt.waitForFunction(() => receipts.length === 1);
        assert.deepEqual(await vtt.evaluate(() => Promise.all(receipts)), [{ ok: true, active: true }]);
        await pump(A, B);
        await waitFor(B, 'Same total without receipt', 1);
        await waitFor(B, 'Seen in Roll20', 0);
        await B.ev(() => boot());
        await openGame(B);
        await waitFor(B, 'Same total without receipt', 1);
        await waitFor(B, 'Seen in Roll20', 0);
        await vtt.close();
    });

    await test('8 A verified Foundry receipt arriving late removes the relay; private renders yield no receipt', async () => {
        const publicRoll = await render(A, 'Seen later in Foundry', 0, undefined, true);
        assert.equal(publicRoll.result.queued, true);
        await pump(A, B);
        await waitFor(B, 'Seen later in Foundry', 1);

        await B.context.route('https://foundry.test/game', route => route.fulfill({
            contentType: 'text/html', body: '<main>Foundry test chat</main>'
        }));
        const foundry = await B.context.newPage();
        await foundry.goto('https://foundry.test/game');
        await foundry.addScriptTag({ content: VTT });
        const responses = await foundry.evaluate(async id => {
            const promises = [];
            window.sendCustomEvent = (_event, [rollId]) => promises.push(
                workerRequest({ action: 'lc-sync-vtt-seen', source: 'foundry', rollId }, location.href));
            const flags = { world: { lightcorePeerRoll: id } };
            const html = document.querySelector('main');
            lcSyncFoundryReceipt({ flags, whisper: ['gm'] }, html);
            lcSyncFoundryReceipt({ flags, isContentVisible: false }, html);
            lcSyncFoundryReceipt({ flags, blind: true }, html);
            if (promises.length) throw new Error('A private Foundry message produced a receipt');
            lcSyncFoundryReceipt({ flags, whisper: [] }, html);
            return Promise.all(promises);
        }, publicRoll.id);
        assert.deepEqual(responses, [{ ok: true, active: true }]);
        await waitFor(B, 'Seen later in Foundry', 0);
        await foundry.close();
    });

    await test('9 Offline retry and sign-out: no speculative card and no stale viewer data', async () => {
        offline.a = true;
        const response = await A.ev(r => send(r, sheet('111', 7)), roll('offline-init', {
            occurredAt: new Date(Date.now() + 9000).toISOString(), title: 'After reconnect',
            attackRolls: [resolved(24.2, 17, 7.2)]
        }));
        assert.equal(response.queued, true);
        await tick(A).catch(() => {});
        const alarms = await A.ev(() => window.alarms);
        assert.equal(alarms.at(-1)[0], 'create');
        await tick(B);
        await waitFor(B, 'After reconnect', 0);
        offline.a = false;
        await A.ev(() => { window.skew = 24000; boot(); });
        await pump(A, B);
        await waitFor(B, 'After reconnect', 1);
        const disconnected = await B.ev(() => send({ action: 'lc-sync-disconnect' }, CONTROL));
        assert.equal(disconnected.ok, true);
        await B.game.locator('.wb20-peer-rolls').waitFor({ state: 'detached', timeout: 12000 });
        assert.equal((await B.ev(() => send({ action: 'lc-sync-read' }, sheet('222', 7)))).active, false);
    });

    assert.deepEqual(errors, []);
    if (results.includes(false)) process.exitCode = 1;
    await browser.close();
    db.close();
})().catch(error => { console.error(error); process.exit(1); });
