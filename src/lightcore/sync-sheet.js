// Sheet-side publisher and display for the authenticated Discord session.
const lcSyncCompletedRequests = new WeakSet();
let lcSyncLinkedSheet = null;

function lcSyncSheetRequest(message) {
    return new Promise(resolve => {
        let timeout;
        const finish = response => {
            clearTimeout(timeout);
            resolve(response);
        };
        try {
            if (!chrome.runtime.id) return finish(null);
            timeout = setTimeout(() => finish(null), 20000);
            chrome.runtime.sendMessage(message, response => finish(chrome.runtime.lastError ? null : response));
        } catch (_) {
            finish(null);
        }
    });
}

function lcSyncOfferRoll(request, title, whisper, originalWhisper, attackRolls, damageRolls, totalDamages) {
    if (request['waybeyond20-local-summary'] || request.character?.type !== 'Character' ||
        (!attackRolls.length && !damageRolls.length && !Object.keys(totalDamages).length)) return;
    // A re-render is the same completion, even when a delivery adapter mutated its audience.
    if (lcSyncCompletedRequests.has(request)) return;
    lcSyncCompletedRequests.add(request);
    if (whisper !== 0 || (originalWhisper !== undefined && originalWhisper !== 0)) return;
    const input = {
        operationId: crypto.randomUUID(), occurredAt: new Date().toISOString(),
        whisper, originalWhisper, title, actorLabel: request.character.name,
        attackRolls, damageRolls, totalDamages
    };
    if (lcSyncLinkedSheet === location.href) request['lightcore-peer-roll-id'] = input.operationId;
    return lcSyncSheetRequest({ action: 'lc-sync-observe', fact: { kind: 'roll.resolved', input } });
}

(function lcSyncStartPeerFeed() {
    if (typeof chrome === 'undefined' || chrome.runtime?.getManifest().manifest_version !== 3 ||
        window.top !== window) return;
    const panel = document.createElement('details');
    panel.className = 'wb20-peer-rolls';
    const heading = document.createElement('summary');
    heading.textContent = 'Discord session rolls';
    const list = document.createElement('ol');
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    panel.append(heading, status, list);

    let url = '', running = false, lastView = null, nextCheck = 0;
    function describe(roll) {
        const terms = roll.parts.flatMap(part => {
            if (typeof part === 'number') return [part < 0 ? '− ' + Math.abs(part) : '+ ' + part];
            const dice = part.rolls.filter(die => die.roll !== null)
                .map(die => die.roll + (die.discarded ? ' dropped' : ''));
            return dice.length ? [dice.join(', ')] : [];
        });
        return roll.total + (terms.length ? ' (' + terms.join(' ') + ')' : roll.formula ? ' (' + roll.formula + ')' : '') +
            (roll.discarded ? ' dropped' : '');
    }
    function card(result) {
        const row = document.createElement('li');
        const title = document.createElement('strong');
        title.textContent = result.actor + ' · ' + result.title;
        const breakdown = document.createElement('ul');
        for (const { label, roll } of [
            ...result.attacks.map(roll => ({ roll })),
            ...result.totals,
            ...result.damages
        ]) {
            const line = document.createElement('li');
            line.textContent = (label ? label + ' · ' : '') + describe(roll);
            breakdown.append(line);
        }
        row.append(title, breakdown);
        return row;
    }

    async function refresh() {
        if (url !== location.href) {
            url = location.href;
            panel.remove();
            list.replaceChildren();
            lastView = null;
        }
        if (running || document.hidden) return;
        running = true;
        const at = url;
        try {
            const view = await lcSyncSheetRequest({ action: 'lc-sync-read' });
            nextCheck = Date.now() + (view?.active ? 5000 : 30000);
            lcSyncLinkedSheet = location.href === at && view?.active ? at : null;
            if (location.href !== at || !view?.active) {
                panel.remove();
                list.replaceChildren();
                lastView = null;
                return;
            }
            if (!panel.isConnected) (document.querySelector('main') || document.body).prepend(panel);
            if (typeof wayBeyond20ApplySheetTheme === 'function') wayBeyond20ApplySheetTheme(panel, {panel: true});
            const rolls = view.available ? view.rolls : [];
            const info = !view.available ? 'Discord sync is temporarily unavailable.' :
                rolls.length ? 'Relayed from Discord' : 'No peer rolls yet.';
            if (status.textContent !== info) status.textContent = info;
            const nextView = JSON.stringify(rolls);
            if (lastView !== nextView) {
                list.replaceChildren(...rolls.map(card));
                lastView = nextView;
            }
        } finally {
            running = false;
        }
    }

    // Poll while the linked sheet is visible. On ordinary sheets the worker returns
    // inactive without talking to Discord. Navigation replaces the whole view.
    function start() {
        refresh();
        const timer = setInterval(() => {
            try {
                if (chrome.runtime.id) {
                    if (location.href !== url || Date.now() >= nextCheck) refresh();
                    return;
                }
            } catch (_) {}
            panel.remove();
            clearInterval(timer);
            document.removeEventListener('visibilitychange', refresh);
        }, 6000);
        document.addEventListener('visibilitychange', refresh);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
})();
