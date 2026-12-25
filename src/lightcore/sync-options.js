// LightCore session sync: the Settings section. Talks only to the
// worker through lc-sync-* control messages; holds no credential. Renders text
// with textContent only.
(function () {
    const root = document.getElementById('lc-sync-panel');
    if (!root || typeof chrome === 'undefined' || chrome.runtime?.getManifest().manifest_version !== 3) return;
    root.hidden = false;
    if (window.top !== window) {
        document.getElementById('lc-sync-open-page').hidden = false;
        return;
    }
    document.getElementById('lc-sync-controls').hidden = false;
    const $ = id => document.getElementById(id);
    const send = msg => new Promise(resolve => {
        try {
            chrome.runtime.sendMessage(msg, r => resolve(chrome.runtime.lastError
                ? { ok: false, code: 'worker-unavailable' } : (r || { ok: false, code: 'no-response' })));
        } catch (_) { resolve({ ok: false, code: 'worker-unavailable' }); }
    });
    const say = (text, bad) => { const el = $('lc-sync-message'); el.textContent = text || ''; el.classList.toggle('lc-sync-bad', !!bad); };
    let sessions = [];

    function fillActors() {
        const s = sessions.find(x => x.sessionId === $('lc-sync-session').value);
        const sel = $('lc-sync-actor'); sel.textContent = '';
        for (const a of (s ? s.controls : [])) { const o = document.createElement('option'); o.value = a; o.textContent = a; sel.append(o); }
    }
    async function loadSessions() {
        const r = await send({ action: 'lc-sync-sessions' });
        if (!r.ok) return say('Could not list sessions (' + r.code + ').', true);
        sessions = r.sessions;
        const sel = $('lc-sync-session'); sel.textContent = '';
        for (const s of sessions) {
            const o = document.createElement('option'); o.value = s.sessionId;
            o.textContent = (s.name || s.sessionId) + ' · ' + s.role; sel.append(o);
        }
        fillActors();
    }
    async function refresh() {
        const r = await send({ action: 'lc-sync-status' });
        const signedIn = !!(r.ok && r.signedIn);
        if (r.ok && r.serviceUrl) $('lc-sync-url').value = r.serviceUrl;
        $('lc-sync-state').textContent = !r.ok ? 'Unavailable (' + r.code + ')' : !signedIn ? 'Not connected' :
            r.sessionId ? 'Connected · session ' + r.sessionId + ' · ' + (r.actorId || 'no character') +
                (r.characterId ? ' · sheet ' + r.characterId : '') : 'Signed in · choose a session';
        $('lc-sync-connect').hidden = signedIn; $('lc-sync-disconnect').hidden = !signedIn;
        $('lc-sync-session-row').hidden = !signedIn;
        if (r.ok && r.characterId) $('lc-sync-character').value = r.characterId;
        if (signedIn && !sessions.length) await loadSessions();
    }
    $('lc-sync-connect').addEventListener('click', async () => {
        let origin;
        try {
            const url = new URL($('lc-sync-url').value.trim());
            if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
                throw new Error('Expected an HTTPS origin');
            origin = url.origin;
        }
        catch (_) { return say('Enter the session service address (https://…).', true); }
        // Host access for the service is requested here, inside the click.
        const granted = await new Promise(res => chrome.permissions.request({ origins: [origin + '/*'] },
            g => res(!!g && !chrome.runtime.lastError)));
        if (!granted) return say('LightCore Bridge needs permission to reach that service.', true);
        say('Opening Discord sign-in…');
        const r = await send({ action: 'lc-sync-connect', serviceUrl: origin + '/' });
        say(r.ok ? 'Signed in' + (r.displayName ? ' as ' + r.displayName : '') + '.' : 'Sign-in did not finish (' + r.code + ').', !r.ok);
        refresh();
    });
    $('lc-sync-disconnect').addEventListener('click', async () => {
        const r = await send({ action: 'lc-sync-disconnect' }); sessions = [];
        say(r.ok ? 'Disconnected. Nothing more is sent from this browser.' : 'Disconnect failed (' + r.code + ').', !r.ok);
        refresh();
    });
    $('lc-sync-session').addEventListener('change', fillActors);
    $('lc-sync-join').addEventListener('click', async () => {
        const code = $('lc-sync-invite').value.trim(); if (!code) return;
        const r = await send({ action: 'lc-sync-join', inviteCode: code });
        say(r.ok ? 'Joined.' : 'Could not join (' + r.code + ').', !r.ok);
        if (r.ok) { $('lc-sync-invite').value = ''; await loadSessions(); }
    });
    $('lc-sync-select').addEventListener('click', async () => {
        const characterId = $('lc-sync-character').value.trim();
        if (!/^\d{1,20}$/.test(characterId) || !$('lc-sync-actor').value)
            return say('Choose a session and character, then enter a D&D Beyond sheet ID.', true);
        const r = await send({ action: 'lc-sync-select', sessionId: $('lc-sync-session').value, actorId: $('lc-sync-actor').value, characterId });
        say(r.ok ? 'Only the D&D Beyond sheet ' + characterId + ' will share public rolls.' : 'Could not use that choice (' + r.code + ').', !r.ok);
        refresh();
    });
    refresh();
})();
