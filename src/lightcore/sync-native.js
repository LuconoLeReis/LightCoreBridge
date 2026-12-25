// LightCore session sync: native-side pure helpers.
// Classic script: defines globals for the concatenated MV3 worker and content
// scripts. No import/export/require. Node tests read module.exports only when
// it exists. Nothing here performs a roll, a spend, a fetch or a native action.

const LC_SYNC_CONTROL_ACTIONS = Object.freeze([
    'lc-sync-status', 'lc-sync-connect', 'lc-sync-disconnect',
    'lc-sync-sessions', 'lc-sync-join', 'lc-sync-select'
]);
const LC_SYNC_OBSERVE_ACTION = 'lc-sync-observe';
const LC_SYNC_READ_ACTION = 'lc-sync-read';
const LC_SYNC_LIMITS = Object.freeze({ str: 200, rows: 100, parts: 40, dice: 100, id: 128 });

function lcSyncUrl(u) { try { return new URL(String(u || '')); } catch (_) { return null; } }

function lcSyncIsSheetUrl(u) {
    const url = lcSyncUrl(u);
    return !!url && url.protocol === 'https:' &&
        (url.hostname === 'www.dndbeyond.com' || url.hostname === 'dndbeyond.com') &&
        /^\/(?:profile\/[^/]+\/)?characters\/\d+(?:\/|$)/.test(url.pathname);
}

// Decide what a message sender may do. Authority comes from the browser's
// sender record, never from fields inside the request.
function lcSyncClassifySender(request, sender, runtimeId, extensionOrigin) {
    const action = request && request.action;
    const deny = reason => ({ ok: false, reason });
    if (!sender || sender.id !== runtimeId) return deny('foreign-sender');
    if (LC_SYNC_CONTROL_ACTIONS.includes(action)) {
        const url = lcSyncUrl(sender.url);
        // Compare scheme+host: some URL parsers report "null" as the origin of
        // non-special schemes such as chrome-extension:.
        if (!url || (url.protocol + '//' + url.host) !== extensionOrigin || url.pathname !== '/options.html')
            return deny('control-requires-extension-page');
        // The settings page embedded in a web page still runs as an extension
        // page, but control stays with the top-level options/popup documents.
        if (sender.tab && sender.frameId !== 0 && sender.frameId !== undefined)
            return deny('control-from-embedded-frame');
        return { ok: true, role: 'control' };
    }
    if (action === LC_SYNC_OBSERVE_ACTION || action === LC_SYNC_READ_ACTION) {
        if (!sender.tab || !Number.isInteger(sender.tab.id)) return deny('observe-requires-tab');
        if (sender.frameId !== 0) return deny('observe-requires-top-frame');
        if (!lcSyncIsSheetUrl(sender.url) || !lcSyncIsSheetUrl(sender.tab.url)) return deny('sheet-fact-from-non-sheet');
        if (action === LC_SYNC_OBSERVE_ACTION && request.fact?.kind !== 'roll.resolved') return deny('unknown-kind');
        return { ok: true, role: 'sheet' };
    }
    return deny('not-sync-action');
}

// ---- Projection: explicit allowlist, bounded, finite. ----
function lcSyncStr(v, max = LC_SYNC_LIMITS.str) {
    return typeof v === 'string' ? v.slice(0, max) : (typeof v === 'number' && Number.isFinite(v) ? String(v) : null);
}
function lcSyncNum(v) { return typeof v === 'number' && Number.isFinite(v) ? v : null; }
function lcSyncId(v) {
    return typeof v === 'string' && v.length > 0 && v.length <= LC_SYNC_LIMITS.id && /^[A-Za-z0-9:._-]+$/.test(v) ? v : null;
}

function lcSyncProjectDie(p) {
    if (!p || typeof p !== 'object') return lcSyncNum(p);
    if (Array.isArray(p.rolls) || p.faces !== undefined) {
        return {
            formula: lcSyncStr(p.formula), total: lcSyncNum(p.total), faces: lcSyncNum(p.faces),
            amount: lcSyncNum(p.amount),
            rolls: (Array.isArray(p.rolls) ? p.rolls : []).slice(0, LC_SYNC_LIMITS.dice).map(r => ({
                roll: lcSyncNum(r && r.roll), discarded: !!(r && r.discarded)
            }))
        };
    }
    return null;
}
function lcSyncProjectRollJson(r) {
    if (!r || typeof r !== 'object') return null;
    const total = lcSyncNum(r.total);
    if (total === null) return null;
    return {
        formula: lcSyncStr(r.formula), total, type: lcSyncStr(r.type, 32),
        critical: !!r['critical-success'], fumble: !!r['critical-failure'], discarded: !!r.discarded,
        parts: (Array.isArray(r.parts) ? r.parts : []).slice(0, LC_SYNC_LIMITS.parts).map(lcSyncProjectDie)
            .filter(x => x !== null && x !== undefined)
    };
}

// Only explicitly public rolls can go to the shared session feed.
function lcSyncPublicRoll(whisper, originalWhisper) {
    return whisper === 0 && (originalWhisper === undefined || originalWhisper === 0);
}

// Called at the completed-roll point with values the renderer already resolved.
// operationId is minted once by the caller at completion and reused forever.
function lcSyncProjectRoll(input) {
    const operationId = lcSyncId(input && input.operationId);
    if (!operationId) return { error: 'invalid-operation-id' };
    if (!lcSyncPublicRoll(input.whisper, input.originalWhisper)) return { error: 'private-kept-local' };
    const attacks = (Array.isArray(input.attackRolls) ? input.attackRolls : []).slice(0, LC_SYNC_LIMITS.rows)
        .map(lcSyncProjectRollJson).filter(Boolean);
    const damages = (Array.isArray(input.damageRolls) ? input.damageRolls : []).slice(0, LC_SYNC_LIMITS.rows)
        .map(row => Array.isArray(row) ? { label: lcSyncStr(row[0], 80), roll: lcSyncProjectRollJson(row[1]), flags: lcSyncNum(row[2]) } : null)
        .filter(row => row && row.roll);
    const totals = Object.create(null);
    for (const [k, v] of Object.entries(input.totalDamages || {}).slice(0, 20)) {
        const r = lcSyncProjectRollJson(v);
        if (r) totals[lcSyncStr(k, 80)] = r;
    }
    if (!attacks.length && !damages.length && !Object.keys(totals).length) return { error: 'no-resolved-results' };
    // No invented headline. The renderer's own typed totals (Damage, Critical Damage, Combined 1 Handed,
    // 1-/2-Handed alternatives, Conditional) are carried as-is. A headline total exists only when it is
    // unambiguous: exactly one kept d20 result and no damage at all (a check, save or bare attack).
    const kept = attacks.filter(r => !r.discarded);
    const unambiguous = kept.length === 1 && !damages.length && !Object.keys(totals).length;
    const payload = {
        rollId: operationId, title: lcSyncStr(input.title), actorLabel: lcSyncStr(input.actorLabel, 80),
        attackRolls: attacks, damageRolls: damages, totalDamages: totals,
        activationId: lcSyncId(input.activationId)
    };
    if (unambiguous) payload.total = kept[0].total;
    return { fact: { kind: 'roll.resolved', operationId, audience: 'party', payload } };
}

// Reduce only canonical public roll events received over authenticated catch-up.
function lcSyncReduceShared(view, event) {
    const rolls = view?.peerRolls || [];
    const subject = lcSyncId(event?.subjectActorId);
    const emitter = lcSyncId(event?.emitterId);
    const id = lcSyncId(event?.eventId);
    const audience = typeof event?.audience === 'string' ? event.audience : event?.audience?.kind;
    if (event?.kind !== 'roll.resolved' || audience !== 'party' ||
        !subject || !emitter || !id || event.ownEmitter === true) return { peerRolls: rolls };
    const key = JSON.stringify([emitter, id]);
    if (rolls.some(roll => roll.key === key)) return { peerRolls: rolls };

    const payload = event.payload || {};
    const attacks = (Array.isArray(payload.attackRolls) ? payload.attackRolls : [])
        .slice(0, 20).map(lcSyncProjectRollJson).filter(Boolean);
    const damages = (Array.isArray(payload.damageRolls) ? payload.damageRolls : [])
        .slice(0, 20).map(row => ({
            label: lcSyncStr(row?.label, 80),
            roll: lcSyncProjectRollJson(row?.roll)
        })).filter(row => row.roll);
    const totals = Object.entries(payload.totalDamages || {}).slice(0, 20)
        .map(([label, roll]) => ({ label: lcSyncStr(label, 80), roll: lcSyncProjectRollJson(roll) }))
        .filter(row => row.roll);
    if (!attacks.length && !damages.length && !totals.length) return { peerRolls: rolls };
    return { peerRolls: [{
        key, subject,
        rollId: id === 'lcb:' + payload.rollId ? lcSyncVttRollId(payload.rollId) : null,
        title: lcSyncStr(payload.title) || 'Roll',
        actor: lcSyncStr(payload.actorLabel, 80) || subject, attacks, damages, totals
    }, ...rolls].slice(0, 30) };
}

if (typeof module !== 'undefined' && module.exports)
    module.exports = { lcSyncClassifySender, lcSyncIsSheetUrl, lcSyncProjectRoll, lcSyncReduceShared };
