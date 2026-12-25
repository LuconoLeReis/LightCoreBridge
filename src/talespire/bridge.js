// Official TaleSpire Symbiote URL handoff. No server, remote relay or native DLL.
// A browser handoff is acceptance, not acknowledgment from the game.
function wayBeyond20TaleSpirePrefix(value) {
    const prefix = String(value || '').trim();
    if (!/^talespire:\/\/symbiote\/[A-Za-z0-9._~%+=/-]{1,512}\/$/.test(prefix) ||
        prefix.includes('/../') || /%0[ad]/i.test(prefix))
        throw new Error('Open the LightCore Bridge Symbiote in TaleSpire, copy its connection, and paste it into LightCore settings.');
    return prefix;
}

function wayBeyond20TaleSpireDiceResult(roll) {
    // Preserve WB20's actual die faces and arithmetic. Never ask TaleSpire to roll.
    if (!Array.isArray(roll.parts) || !roll.parts.length || roll.parts.length > 40) return null;
    let result = null, total = 0, sign = '+';
    for (const part of roll.parts) {
        if (part === '+' || part === '-') { sign = part; continue; }
        let operand, value;
        if (Number.isInteger(part)) { operand = {value: part}; value = part; }
        else if (part && [4, 6, 8, 10, 12, 20, 100].includes(part.faces) && Array.isArray(part.rolls)) {
            const kept = part.rolls.filter(die => !die.discarded);
            if (!kept.length || kept.length > 100 || kept.some(die => !Number.isInteger(die.roll) || die.roll < 1 || die.roll > part.faces)) return null;
            operand = {kind: 'd' + part.faces, results: kept.map(die => die.roll)};
            value = kept.reduce((sum, die) => sum + die.roll, 0);
            // Minimums and other WB20 adjustments remain arithmetic, not invented faces.
            if (!Number.isInteger(part.total)) return null;
            if (part.total !== value) operand = {operator: '+', operands: [operand, {value: part.total - value}]};
            value = part.total;
        } else return null; // Unsupported shapes retain the exact total/formula below.
        if (!result) result = sign === '-' ? {operator: '-', operands: [{value: 0}, operand]} : operand;
        else result = {operator: sign, operands: [result, operand]};
        total += sign === '-' ? -value : value;
        sign = '+';
    }
    return total === roll.total ? result : null;
}

function wayBeyond20TaleSpirePacket(message) {
    if (message.action !== 'rendered-roll') throw new Error('TaleSpire requires a resolved roll. Refresh the D&D Beyond tab after selecting TaleSpire.');
    const whisper = Number(message.whisper);
    if (![0, 1, 3].includes(whisper)) throw new Error('Resolve the roll audience before sending to TaleSpire.');
    const text = (value, max) => String(value || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, max);
    const who = whisper === 3 ? 'Hidden creature' : text(message.character, 100);
    const title = whisper === 3 ? 'Hidden roll' : text(message.title, 140);
    const rows = [];
    const add = (name, roll) => {
        if (!roll || roll.discarded) return;
        const initiative = message.request?.type === 'initiative';
        if (!(Number.isInteger(roll.total) || (initiative && Number.isFinite(roll.total))) || Math.abs(roll.total) > 2147483647)
            throw new Error('TaleSpire cannot display this invalid or unsupported roll total.');
        const formula = String(roll.formula || '');
        if (formula.length > 500) throw new Error('This formula is too long for the TaleSpire handoff.');
        rows.push({name: text(name, 140), formula, total: roll.total,
            ...(initiative ? {initiative: true} : {}),
            diceResult: Number.isInteger(roll.total) ? wayBeyond20TaleSpireDiceResult(roll) : null,
            critical: !!roll['critical-success'], failure: !!roll['critical-failure']});
    };
    for (const roll of message.attack_rolls || []) add(title, roll);
    for (const [label, roll] of message.damage_rolls || []) {
        if (roll && typeof roll === 'object') add(label, roll);
    }
    // Some custom/card renderers provide only totals, not component rolls.
    if (!(message.damage_rolls || []).some(row => row[1] && typeof row[1] === 'object'))
        for (const [label, roll] of Object.entries(message.total_damages || {})) add(label, roll);
    if (rows.length > 20) throw new Error('This roll has too many parts for a single TaleSpire handoff.');
    if (!message['waybeyond20-talespire-id']) message['waybeyond20-talespire-id'] = crypto.randomUUID();
    return {v: 1, id: message['waybeyond20-talespire-id'], who, title,
        audience: whisper === 1 ? 'gms' : 'board', rows};
}

async function wayBeyond20SendTaleSpire(message, sender, sendResponse) {
    const respond = (success, error = null) => sendResponse({success, delivered:success, error, vtt: ['talespire'], request: message});
    if (message.action !== 'rendered-roll') { respond(false); return; }
    // Missing configuration is idle, not a reason to nag on every roll.
    // Preserve the resolved local result without claiming TaleSpire delivery.
    if (!String(settings['talespire-url'] || '').trim()) {
        sendResponse({success:false,error:null,vtt:['dndbeyond'],request:message}); return;
    }
    try {
        if (!sender.tab || !Number.isInteger(sender.tab.id)) throw new Error('Send TaleSpire rolls from an open D&D Beyond tab.');
        const packet=wayBeyond20TaleSpirePacket(message);
        const connection = wayBeyond20TaleSpirePrefix(settings['talespire-url']);
        let queued;
        try {
            queued = await wb20TaleSpireReturnRequest('/command', {type:'roll-result', connection, packet}, 350);
        } catch (_) {
            // Helper stopped or an older helper does not accept roll commands.
            respond(false);
            return;
        }
        respond(queued?.ok === true && await wb20TaleSpireAwaitReceipt(packet.id));
    } catch (error) { respond(false, String(error.message || error)); }
}

async function wb20TaleSpireAwaitReceipt(id) {
    // Finite, per-roll checks only: no extra background interval or retry of delivery.
    const deadline=Date.now()+2000;
    for (let attempt=0;attempt<9 && Date.now()<deadline;attempt++) {
        if(attempt)await new Promise(resolve=>setTimeout(resolve,250));
        try {
            const state=await wb20TaleSpireReturnRequest('/receipts',undefined,300);
            if(state.ids?.includes(id))return true;
        } catch(_){return false;}
    }
    return false;
}
