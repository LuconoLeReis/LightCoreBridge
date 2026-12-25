// A receipt suppresses only a local display of the same authenticated roll.
// It never publishes an event, changes the result, or proves another player saw it.
function lcSyncVttRollId(value) {
    return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
        ? value : null;
}

function lcSyncVttPublicId(request, whisper) {
    const original = request?.['original-whisper'];
    return whisper === 0 && request?.whisper === 0 && (original === undefined || original === 0)
        ? lcSyncVttRollId(request['lightcore-peer-roll-id']) : null;
}

function lcSyncSendVttReceipt(source, rollId) {
    if (!lcSyncVttRollId(rollId)) return;
    try {
        if (chrome.runtime.id) chrome.runtime.sendMessage({ action: 'lc-sync-vtt-seen', source, rollId },
            () => { void chrome.runtime.lastError; });
    } catch (_) {}
}

function lcSyncFoundryReceipt(message, html) {
    if (!html || message.visible === false || message.isContentVisible === false || message.blind ||
        message.whisper?.length) return;
    const id = lcSyncVttRollId(message.flags?.world?.lightcorePeerRoll);
    if (id) sendCustomEvent('LightCoreRollSeen', [id]);
}

// Roll20 renders the reference alongside the original resolved result in one chat card.
function lcSyncRoll20Result(value, request) {
    const id = lcSyncVttPublicId(request.request, request.whisper);
    return id ? value + ' [Roll reference](https://app.roll20.net/editor/#lcb-roll-' + id + ')' : value;
}

function lcSyncWatchRoll20Chat(chat, received = lcSyncSendVttReceipt) {
    if (!chat) return;
    const selector = 'a[href^="https://app.roll20.net/editor/#lcb-roll-"]';
    const observed = new WeakSet();
    function consider(anchor) {
        if (observed.has(anchor) || !chat.contains(anchor) || !anchor.closest('.message')?.querySelector('.inlinerollresult')) return;
        const id = lcSyncVttRollId(anchor.hash.slice('#lcb-roll-'.length));
        if (!id) return;
        observed.add(anchor);
        anchor.hidden = true;
        received('roll20', id);
    }
    const observer = new MutationObserver(changes => {
        for (const change of changes) {
            const message = change.target.closest?.('.message');
            if (message) message.querySelectorAll(selector).forEach(consider);
            for (const node of change.addedNodes) {
                if (node.matches?.(selector)) consider(node);
                node.querySelectorAll?.(selector).forEach(consider);
            }
        }
    });
    observer.observe(chat, { childList: true, subtree: true });
    chat.querySelectorAll(selector).forEach(consider);
    return observer;
}
