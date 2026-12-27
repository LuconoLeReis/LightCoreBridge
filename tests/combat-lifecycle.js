// Combat lifecycle: a sheet restores a fight only when the tabletop confirms it now, or the player resumes it.
// Real turn producer (Roll20), real sheet receiver and real saved state. Each openSheet() is a page load.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = process.env.WB20_SOURCE_ROOT || path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const sheetSource = read('src/dndbeyond/content-scripts/character.js'), roll20Source = read('src/roll20/page-script.js');
const backgroundSource = read('src/extension/background.js');
function fn(source, name, optional) {
    const match = new RegExp('^(?:async )?function ' + name + '\\(', 'm').exec(source);
    if (!match && optional) return '';
    assert.ok(match, name);
    const tail = source.slice(match.index);
    return tail.slice(0, /^}/m.exec(tail).index + 1);
}
let clock = 1000000;
const FakeDate = { now: () => clock };
const HELPERS = ['wb20CombatRecordKey', 'wb20ConfirmCombat', 'wb20CombatIsConfirmed', 'wb20SavedCombat', 'wb20ReadStoredTurnState',
    'wb20ResumeSavedCombat', 'wb20OfferSavedCombat', 'wb20RequestLiveTurn', 'wb20SameEncounter', 'wb20BeginTurnEconomy', 'wb20RollbackTurnEconomy', 'wb20ApplyTurnEconomy', 'wb20TurnObservation', 'wb20TurnUseKey', 'wb20FoundryTurnPosition', 'wb20TurnSteppedBack', 'wb20Roll20Order',
    'wb20SameTurnGame', 'wb20IsCustomTurnId', 'wb20TurnOrderHasCharacter'];
const SHEET = ['wayBeyond20GetTurnTrackerState', 'wayBeyond20TurnTrackerStateEquals', 'wayBeyond20SetTurnTrackerState',
    'wayBeyond20NormalizeTurnTrackerState', 'wayBeyond20HasActiveCombatState', 'wayBeyond20StartCombat', 'wayBeyond20StartNewTurn',
    'wayBeyond20EndCombat', 'wayBeyond20OpenCombatWindow', 'wayBeyond20ResetTurnResourcesFromRoll20', 'wayBeyond20SpendTurnResource', 'wayBeyond20AttackActivationTurnKey'];

const chain = new Proxy(function () {}, { get: (_t, key) => key === '0' ? { outerHTML: '' } : () => chain, apply: () => chain });
function makePlayer(vtt = 'roll20') {
    return { store: {}, vtt };
}
function openSheet(player, { answer = null, talespire = false } = {}) {
    clock += 60000;
    const sent = [], prompts = [], timers = [];
    const c = vm.createContext({
        console, Date: FakeDate, $: chain, sent, prompts, setInterval: () => 0,
        setTimeout: run => timers.push(run), clearTimeout: id => { timers[id - 1] = null; },
        settings: { 'vtt-tab': player.vtt ? { vtt: player.vtt } : null },
        character: { _id: 'hero', _name: 'Hero', _settings: {}, getSetting: (k, d) => player.store[k] ?? d,
            mergeCharacterSettings: (next, done) => { Object.assign(player.store, JSON.parse(JSON.stringify(next))); done?.(); } },
        wayBeyond20GetTrackedSpellEffects: () => [], wayBeyond20ScheduleActiveEffectBadgeRefresh: () => {},
        wayBeyond20InjectTurnResourceTracker: () => {}, wayBeyond20CharacterDebug: () => {},
        wayBeyond20NormalizeNameForTokenMatch: s => String(s || '').toLowerCase(),
        wayBeyond20SendRuntimeMessage: m => sent.push(m),
        wayBeyond20Prompt: async title => { prompts.push(title); const a = typeof answer === 'function' ? await answer() : answer; return a && { find: () => ({ val: () => a }) }; },
        wayBeyond20ParseInteger: v => Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : null,
        wayBeyond20BuildTurnResourceDefaults: () => ({ action: 1, bonusAction: 1, reaction: 1, movement: 30, maxAction: 1,
            maxBonusAction: 1, maxReaction: 1, maxMovement: 30, maxHasteAction: 0, hasteAction: 0 })
    });
    vm.runInContext('var wb20CombatPageStart=Date.now(),wb20ConfirmedCombats=new Set(),wb20LiveTurnRequested="",' +
        'wayBeyond20LastObservedRoll20TokenId="",wayBeyond20LastObservedRoll20WasCharacter=false,wb20HeldForeignTurn=0;', c);
    const economy = /^const (WB20_TURN_ECONOMY = \[[^\]]*\];)/m.exec(sheetSource);
    if (economy) vm.runInContext('var ' + economy[1], c);
    if (talespire) vm.runInContext(read('src/dndbeyond/content-scripts/talespire.js'), c);
    vm.runInContext(HELPERS.map(n => fn(sheetSource, n, true)).join('\n') + '\n' + SHEET.map(n => fn(sheetSource, n)).join('\n'), c);
    vm.runInContext(fn(read('src/dndbeyond/content-scripts/attack-followups.js'),'wayBeyond20SavageOfferKey'),c);
    c.state = () => c.wayBeyond20GetTurnTrackerState();
    c.live = () => c.wayBeyond20HasActiveCombatState(c.state());
    // Run every waiting timer once, as the passage of time would.
    c.settle = () => timers.splice(0).forEach(run => run && run());
    c.turn = () => c.state().currentRoll20Turn || {};
    c.spend = () => c.wayBeyond20SetTurnTrackerState({ ...c.state(), action: 0, bonusAction: 0, reaction: 0 });
    c.actions = () => [c.state().action, c.state().bonusAction, c.state().reaction];
    clock += 1000;
    return c;
}
// The Roll20 tab outlives sheet reloads, so its duplicate filter keeps its memory.
// origin: what background.js stamps on each report, naming the sending game. events: Roll20 also
// announces each tracker change, as the real editor does.
function openRoll20(sheets, origin = null, events = false) {
    const world = { order: '', page: 'map' }, heard = [];
    const c = vm.createContext({ console,
        Campaign: { get: key => key === 'turnorder' ? world.order : world.page, activePage: () => ({ id: 'map' }),
            ...(events ? { on: (_names, run) => heard.push(run), off: () => heard.splice(0) } : {}) },
        document: { readyState: 'complete', getElementById: () => null },
        // As in Roll20: a custom line (id "-1") has no graphic, so no token name.
        wayBeyond20GetGraphicName: id => id === 'hero-token' ? 'Hero' : !id || id === '-1' ? '' : 'Monster ' + id,
        wayBeyond20ReadTurnOrderTargets: order => order.filter(e => e.id !== '-1').map(e => ({ key: e.id, tokenId: e.id,
            name: e.id === 'hero-token' ? 'Hero' : 'Monster ' + e.id })),
        sendCustomEvent: (_name, args) => sheets().forEach(s => origin
            ? s.wayBeyond20ResetTurnResourcesFromRoll20(plain(args[0].current), 'Roll20', { ...origin })
            : s.wayBeyond20ResetTurnResourcesFromRoll20(args[0].current, 'Roll20')) });
    vm.runInContext('var wayBeyond20LastTurnOrderKey="",wayBeyond20SeenTurnKey="",wayBeyond20TurnOrderWatched=null,wayBeyond20TurnOrderMonitorId=1;' +
        ['wayBeyond20ReadCurrentTurn', 'wayBeyond20PollCurrentTurn'].map(n => fn(roll20Source, n)).join('\n') +
        fn(roll20Source, 'wayBeyond20WatchTurnOrder', true) + fn(roll20Source, 'wayBeyond20RestateCurrentTurn', true), c);
    const entries = list => JSON.stringify(list.map(e => typeof e === 'string' ? { id: e, pr: 10, _pageid: 'map' } : e));
    return { world, poll: () => { clock += 1000; c.wayBeyond20PollCurrentTurn(); },
        // A raw order, custom lines included, read by the next poll.
        order: list => { world.order = entries(list); clock += 1000; c.wayBeyond20PollCurrentTurn(); },
        // One tracker change as Roll20 announces it, with no poll in between.
        step: list => { world.order = entries(list); heard.slice().forEach(run => run()); },
        turns: ids => { world.order = JSON.stringify(ids.map(id => ({ id, pr: 10, _pageid: 'map' }))); clock += 1000; c.wayBeyond20PollCurrentTurn(); },
        // The page script answers a sheet's request. An older build has no request to answer.
        restate: () => c.wayBeyond20RestateCurrentTurn?.() };
}
const GAME_A = { tabId: 1, game: 'roll20||Game A' }, GAME_B = { tabId: 2, game: 'roll20||Game B' };
// Two Foundry worlds with the same name on different hosts, and one Foundry report as its page script sends it.
const WORLD_A = { tabId: 11, game: 'fvtt|a.example|Old Keep' }, WORLD_B = { tabId: 12, game: 'fvtt|b.example|Old Keep' };
const fturn = (combat, round, index, tokenId, ids, fresh = false) => ({ active: true, tokenId, tokenName: tokenId === 'h' ? 'Hero' : 'Orc ' + tokenId,
    turnKey: [combat, round, index, tokenId].join('|'), targets: ids.map(id => ({ key: id, tokenId: id, name: id === 'h' ? 'Hero' : 'Orc ' + id })),
    ...(fresh ? { fresh: true } : {}) });
const HERO = ['hero-token', 'orc', 'wolf'], ORC = ['orc', 'wolf', 'hero-token'], WOLF = ['wolf', 'hero-token', 'orc'];
const load = (table, set, sheet) => { set.splice(0, set.length, sheet); if (sheet.wb20RequestLiveTurn) { sheet.wb20RequestLiveTurn(); if (sheet.sent.length) table.restate(); } return sheet; };
const plain = value => JSON.parse(JSON.stringify(value));

// The owner's exact sequence, through each real source receiver. There is only
// one backup; the provisional refreshed state is deliberately not retained.
async function checkSingleBackupSequence(s, go, preceding, own, reload = null, manual = false) {
    go(preceding);
    s.wayBeyond20SetTurnTrackerState({...s.state(), action:0,bonusAction:0,reaction:1,movement:7,
        attacksRemaining:1,hasteAttacksRemaining:0,featureGrants:{test:{remaining:1}},
        combatActionEffects:{Dodge:{active:true}},slots:2,hp:19});
    const before=plain(s.state()), beforeKey=s.wayBeyond20AttackActivationTurnKey(), beforeSavage=s.wayBeyond20SavageOfferKey();
    if (manual) {
        s.wayBeyond20StartNewTurn();
        const backup=plain(s.state().turnEconomyBackup.economy), number=s.state().localTurnNumber;
        s.wayBeyond20SetTurnTrackerState({...s.state(),action:0});
        const manualKey=s.wayBeyond20AttackActivationTurnKey(), manualSavage=s.wayBeyond20SavageOfferKey();
        go(own);
        assert.equal(s.wayBeyond20AttackActivationTurnKey(),manualKey,'adoption preserves once-per-turn identity');
        assert.equal(s.wayBeyond20SavageOfferKey(),manualSavage,'adoption preserves Savage offer identity');
        assert.equal(s.state().action,0,'tracker adopts manual turn without refreshing');
        assert.equal(s.state().localTurnNumber,number,'no second turn increment');
        assert.deepEqual(plain(s.state().turnEconomyBackup.economy),backup,'no second backup');
    } else go(own);
    assert.deepEqual(plain(s.actions()),manual ? [0,1,1] : [1,1,1]); assert.equal(s.state().movement,30);
    assert.equal(s.state().attacksRemaining,0);assert.deepEqual(plain(s.state().featureGrants),{});
    assert.equal(s.state().turnEconomyBackup.economy.action,0);
    const provisionalKey=s.wayBeyond20AttackActivationTurnKey(), provisionalSavage=s.wayBeyond20SavageOfferKey();
    // Nested current state and backup must not share references.
    s.state().featureGrants.test={remaining:999};
    go(preceding);
    assert.deepEqual(plain(s.actions()),[0,0,1]); assert.equal(s.state().movement,7);
    assert.equal(s.state().attacksRemaining,1);
    assert.deepEqual(plain(s.state().featureGrants),{test:{remaining:1}});
    assert.deepEqual(plain(s.state().combatActionEffects),{Dodge:{active:true}});
    assert.equal(s.state().localTurnNumber,before.localTurnNumber || 0);
    assert.equal(s.wayBeyond20AttackActivationTurnKey(),beforeKey,'rollback restores preceding turn identity');
    assert.equal(s.wayBeyond20SavageOfferKey(),beforeSavage);
    assert.equal(s.state().turnEconomyBackup,undefined,'rollback deletes the backup');
    if(reload) s=reload();
    assert.equal(s.wayBeyond20SpendTurnResource('reaction'),true);
    assert.equal(s.state().reaction,0);
    go(preceding); // repeated report must not refund the reaction
    s.wayBeyond20SetTurnTrackerState(s.wb20RollbackTurnEconomy(s.state()));
    assert.equal(s.state().reaction,0);
    go(own);
    assert.deepEqual(plain(s.actions()),[1,1,1]);
    assert.equal(s.state().turnEconomyBackup.economy.reaction,0,'new backup includes intervening reaction');
    assert.notEqual(s.wayBeyond20AttackActivationTurnKey(),provisionalKey,'advance again has a fresh use identity');
    assert.notEqual(s.wayBeyond20SavageOfferKey(),provisionalSavage);
    assert.equal(s.state().slots,2);assert.equal(s.state().hp,19);
    assert.equal(s.state().turnLedger,undefined,'no turn history');
    assert.equal(s.state().turnEconomyBackup.economy.turnEconomyBackup,undefined,'no nested backup');
    const now=plain(s.state());go(own);
    assert.deepEqual(plain(s.state()),now,'duplicate own-turn report changes nothing');
}

const cases = {
    'stale Roll20 combat with no tabletop is inactive, saved and never restored by itself': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set);
        const first = load(t, set, openSheet(p)); t.turns(ORC); t.turns(HERO); first.spend();
        assert.equal(first.live(), true);
        const next = openSheet(p);
        assert.equal(next.live(), false); assert.notEqual(next.state().inCombat, true);
        next.wayBeyond20SetTurnTrackerState({ ...next.state(), movement: 5 });
        assert.equal(next.live(), false, 'an unrelated write does not revive it');
        assert.ok(next.wb20SavedCombat(), 'it can still be resumed');
    },
    'reload during the same live turn restores the fight and keeps spent resources': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set);
        const first = load(t, set, openSheet(p)); t.turns(ORC); t.turns(HERO); first.spend();
        const turn = first.state().localTurnNumber, next = load(t, set, openSheet(p));
        assert.equal(next.sent.length, 1); assert.equal(next.live(), true);
        assert.deepEqual(plain(next.actions()), [0, 0, 0]); assert.equal(next.state().localTurnNumber, turn);
        next.wb20RequestLiveTurn(); assert.equal(next.sent.length, 1, 'asks once');
    },
    'reload after the turn moved on keeps the reaction spent, then refills on the next own turn': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set);
        const first = load(t, set, openSheet(p)); t.turns(ORC); t.turns(HERO); first.spend();
        set.length = 0; t.turns(ORC);
        const next = load(t, set, openSheet(p));
        assert.equal(next.live(), true); assert.deepEqual(plain(next.actions()), [0, 0, 0]);
        const turn = next.state().localTurnNumber; t.turns(WOLF); t.turns(HERO);
        assert.deepEqual(plain(next.actions()), [1, 1, 1]); assert.equal(next.state().localTurnNumber, turn + 1);
    },
    'a different fight starts fresh': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set);
        const first = load(t, set, openSheet(p)); t.turns(ORC); t.turns(HERO); first.spend();
        const started = first.state().combatStartedAt; set.length = 0; t.turns(['dragon', 'hero-token']);
        const next = load(t, set, openSheet(p));
        assert.equal(next.live(), true); assert.deepEqual(plain(next.actions()), [1, 1, 1]);
        assert.ok(next.state().combatStartedAt > started); assert.equal(next.state().localTurnNumber, 0);
    },
    'a tracker emptied while the sheet was closed ends the saved fight': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set);
        load(t, set, openSheet(p)); t.turns(ORC); set.length = 0; t.turns([]);
        const next = load(t, set, openSheet(p));
        assert.equal(next.live(), false); assert.equal(next.wb20SavedCombat(), null, 'nothing left to resume');
    },
    'a closed Roll20 tracker with an old order is roleplay, and closing it ends the fight': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set);
        t.world.page = false; const sheet = load(t, set, openSheet(p)); t.turns(ORC);
        assert.equal(sheet.live(), false);
        t.world.page = 'map'; t.poll(); assert.equal(sheet.live(), true);
        t.world.page = false; t.poll(); assert.equal(sheet.live(), false);
    },
    'an unknown Roll20 tracker page is not treated as closed': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set);
        t.world.page = undefined; const sheet = load(t, set, openSheet(p)); t.turns(ORC); assert.equal(sheet.live(), true);
    },
    'manual End stays ended through repeats and a reload, until the turn changes': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set);
        const first = load(t, set, openSheet(p)); t.turns(ORC); first.wayBeyond20EndCombat(); t.restate();
        assert.equal(first.live(), false);
        const next = load(t, set, openSheet(p)); assert.equal(next.live(), false); assert.equal(next.wb20SavedCombat(), null);
        t.turns(WOLF); assert.equal(next.live(), true);
    },
    'saved Initiative or manual combat is offered, and Resume then End works': async () => {
        for (const source of ['D&D Beyond Initiative', 'Manual Combat']) {
            const p = makePlayer(null), first = openSheet(p); first.wayBeyond20StartCombat(source, true); first.spend();
            const next = openSheet(p, { answer: 'resume' }); assert.equal(next.live(), false);
            await next.wayBeyond20OpenCombatWindow();
            assert.equal(next.prompts.length, 1); assert.equal(next.live(), true); assert.deepEqual(plain(next.actions()), [0, 0, 0]);
            next.wayBeyond20EndCombat(); assert.equal(next.live(), false);
            assert.equal(openSheet(p).wb20SavedCombat(), null);
        }
    },
    'cancel leaves it inactive; Start new resets': async () => {
        const p = makePlayer(null), first = openSheet(p); first.wayBeyond20StartCombat('Manual Combat', true); first.spend();
        const no = openSheet(p, { answer: null }); await no.wayBeyond20OpenCombatWindow(); assert.equal(no.live(), false);
        const yes = openSheet(p, { answer: 'new' }); await yes.wayBeyond20OpenCombatWindow();
        assert.equal(yes.live(), true); assert.deepEqual(plain(yes.actions()), [1, 1, 1]);
    },
    'a resumed Roll20 fight becomes local, and an answer arriving during the question wins': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set);
        load(t, set, openSheet(p)); t.turns(ORC);
        const local = openSheet(p, { answer: 'resume' }); await local.wayBeyond20OpenCombatWindow();
        assert.equal(local.state().combatSource, 'Manual Combat'); assert.equal(local.state().currentRoll20Turn, null);
        const p2 = makePlayer(), first = load(t, set, openSheet(p2)); assert.equal(first.live(), true); first.spend();
        const next = openSheet(p2, { answer: () => { set.splice(0, set.length, next); t.restate(); return 'new'; } });
        await next.wayBeyond20OpenCombatWindow();
        assert.equal(next.state().combatSource, 'Roll20'); assert.deepEqual(plain(next.actions()), [0, 0, 0]);
    },
    'an idle tabletop never ends or erases a local fight': async () => {
        const p = makePlayer(null), set = [], t = openRoll20(() => set);
        const first = load(t, set, openSheet(p)); first.wayBeyond20StartCombat('Manual Combat', true); t.turns([]);
        assert.equal(first.live(), true);
        const next = load(t, set, openSheet(p)); assert.equal(next.live(), false); assert.ok(next.wb20SavedCombat());
    },
    'two sheet tabs: the second confirms the same fight and End in one ends it for a reload': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set);
        const a = load(t, set, openSheet(p)); t.turns(ORC); const b = openSheet(p); set.push(b); t.restate();
        assert.equal(a.live(), true); assert.equal(b.live(), true); assert.equal(a.state().combatStartedAt, b.state().combatStartedAt);
        a.wayBeyond20EndCombat(); assert.equal(openSheet(p).live(), false);
    },
    'Foundry: round change refills, same turn does not, another combat is fresh, none stays inactive': async () => {
        const p = makePlayer('fvtt');
        const turn = (combat, round, index, tokenId) => ({ active: true, tokenId, tokenName: tokenId === 'h' ? 'Hero' : 'Orc', turnKey: [combat, round, index, tokenId].join('|'), targets: [] });
        const a = openSheet(p); a.wayBeyond20ResetTurnResourcesFromRoll20(turn('c1', 1, 0, 'h'), 'Foundry'); a.spend();
        const same = openSheet(p); assert.equal(same.live(), false);
        same.wayBeyond20ResetTurnResourcesFromRoll20(turn('c1', 1, 0, 'h'), 'Foundry');
        assert.equal(same.live(), true); assert.deepEqual(plain(same.actions()), [0, 0, 0]);
        const later = openSheet(p); later.wayBeyond20ResetTurnResourcesFromRoll20(turn('c1', 2, 0, 'h'), 'Foundry');
        assert.deepEqual(plain(later.actions()), [1, 1, 1]); assert.equal(later.state().localTurnNumber, 2);
        later.spend(); const other = openSheet(p); other.wayBeyond20ResetTurnResourcesFromRoll20(turn('c2', 1, 1, 'o'), 'Foundry');
        assert.deepEqual(plain(other.actions()), [1, 1, 1]); assert.equal(other.state().localTurnNumber, 0);
        other.wayBeyond20ResetTurnResourcesFromRoll20({ active: false }, 'Foundry'); assert.equal(other.live(), false);
    },
    'Roll20 advance, rollback, reaction, advance again uses one backup': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set), s = load(t, set, openSheet(p));
        const go = i => t.turns([ORC, WOLF, HERO][i]);
        await checkSingleBackupSequence(s, go, 1, 2);
        const turn = s.state().localTurnNumber;
        t.restate(); t.restate(); assert.equal(s.state().localTurnNumber, turn);
        t.turns(ORC); t.turns(WOLF); t.turns(HERO);
        assert.equal(s.state().localTurnNumber, turn + 1, 'a real next round refreshes');
    },
    'a reaction between turns stays spent through a rewind and until the next own turn': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set), s = load(t, set, openSheet(p));
        t.turns(WOLF); t.turns(HERO); t.turns(ORC);
        s.wayBeyond20SetTurnTrackerState({ ...s.state(), reaction: 0 });
        t.turns(WOLF); t.turns(ORC); t.turns(WOLF); assert.deepEqual(plain(s.actions()), [1, 1, 0]);
        t.turns(HERO); assert.deepEqual(plain(s.actions()), [1, 1, 1]);
    },
    'Foundry advance, rollback, reaction, advance again also works across a reload': async () => {
        const p = makePlayer('fvtt'); let s = openSheet(p);
        const turn = index => ({active:true,tokenId:'ohw'[index],tokenName:['Orc','Hero','Wolf'][index],
            turnKey:['c1',2,index,'ohw'[index]].join('|'),targets:[]});
        const go = i => s.wayBeyond20ResetTurnResourcesFromRoll20(turn(i), 'Foundry');
        await checkSingleBackupSequence(s, go, 0, 1, () => {
            s = openSheet(p); go(0); return s;
        });
    },
    'TaleSpire advance, rollback, reaction, advance again uses the same functions': async () => {
        const p = makePlayer('talespire'), ids = ['orc', 'hero', 'wolf'], s = openSheet(p, {talespire:true});
        p.store['waybeyond20-talespire-mini'] = {campaignId:'camp',id:'hero'};
        const go = i => s.wb20TSApplySnapshot({v:1,campaignId:'camp',boardId:'board',tracking:true,
            order:ids.map(id=>({id,name:id})),activeIndex:i,units:{name:'ft',numberPerTile:5},
            creatures:ids.map(id=>({id,name:id,boardId:'board',position:{x:0,y:0,z:0,locId:0}}))},true);
        await checkSingleBackupSequence(s, go, 0, 1);
    },
    'Roll20 manual New Turn then tracker arrival retains the original backup': async () => {
        const p=makePlayer(),set=[],t=openRoll20(()=>set),s=load(t,set,openSheet(p));
        await checkSingleBackupSequence(s,i=>t.turns([ORC,WOLF,HERO][i]),1,2,null,true);
    },
    'Foundry manual New Turn then tracker arrival retains the original backup': async () => {
        const p=makePlayer('fvtt'),s=openSheet(p);
        const go=i=>s.wayBeyond20ResetTurnResourcesFromRoll20({active:true,tokenId:'ohw'[i],
            tokenName:['Orc','Hero','Wolf'][i],turnKey:['c1',2,i,'ohw'[i]].join('|'),targets:[]},'Foundry');
        await checkSingleBackupSequence(s,go,0,1,null,true);
    },
    'TaleSpire manual New Turn then tracker arrival retains the original backup': async () => {
        const p=makePlayer('talespire'),s=openSheet(p,{talespire:true}),ids=['orc','hero','wolf'];
        p.store['waybeyond20-talespire-mini']={campaignId:'camp',id:'hero'};
        const go=i=>s.wb20TSApplySnapshot({v:1,campaignId:'camp',boardId:'board',tracking:true,
            order:ids.map(id=>({id,name:id})),activeIndex:i,units:{name:'ft',numberPerTile:5},
            creatures:ids.map(id=>({id,name:id,boardId:'board',position:{x:0,y:0,z:0,locId:0}}))},true);
        await checkSingleBackupSequence(s,go,0,1,null,true);
    },
    'Roll20 custom round counter and changed pr do not hide a rollback': async () => {
        const p=makePlayer(),set=[],t=openRoll20(()=>set),s=load(t,set,openSheet(p));
        const entry=id=>({id,pr:10,_pageid:'map'}),counter=pr=>({id:'-1',custom:'Round',pr,formula:'+1'});
        const send=entries=>{t.world.order=JSON.stringify(entries);t.poll();};
        send([entry('wolf'),counter(1),entry('hero-token'),entry('orc')]);
        s.wayBeyond20SetTurnTrackerState({...s.state(),action:0,reaction:1});
        send([counter(2),entry('hero-token'),entry('orc'),entry('wolf')]);
        send([entry('hero-token'),entry('orc'),entry('wolf'),counter(2)]);
        assert.equal(s.state().action,1);
        send([counter(2),entry('hero-token'),entry('orc'),entry('wolf')]);
        send([entry('wolf'),counter(2),entry('hero-token'),entry('orc')]);
        assert.equal(s.state().action,0,'rewind past a custom counter restores backup');
        assert.equal(s.wayBeyond20SpendTurnResource('reaction'),true);
        send([entry('hero-token'),entry('orc'),entry('wolf'),counter(3)]);
        assert.equal(s.state().turnEconomyBackup.economy.reaction,0);
    },
    'New Turn during an own tracked turn is not refreshed by its restatement': async () => {
        for (const vtt of ['roll20','fvtt','talespire']) {
            const p=makePlayer(vtt),s=openSheet(p,{talespire:vtt==='talespire'}),ids=['orc','hero','wolf'];
            p.store['waybeyond20-talespire-mini']={campaignId:'camp',id:'hero'};
            const go=i=>{
                if(vtt==='talespire') s.wb20TSApplySnapshot({v:1,campaignId:'camp',boardId:'board',tracking:true,
                    order:ids.map(id=>({id,name:id})),activeIndex:i,units:{name:'ft',numberPerTile:5},
                    creatures:ids.map(id=>({id,name:id,boardId:'board',position:{x:0,y:0,z:0,locId:0}}))},true);
                else s.wayBeyond20ResetTurnResourcesFromRoll20({active:true,tokenId:ids[i],tokenName:i===1?'Hero':ids[i],
                    turnKey:vtt==='fvtt'?['c1',1,i,ids[i]].join('|'):JSON.stringify(ids.slice(i).concat(ids.slice(0,i)).map(id=>({id}))),targets:[]},vtt==='fvtt'?'Foundry':'Roll20');
            };
            go(0);go(1);s.wayBeyond20StartNewTurn();s.spend();
            const number=s.state().localTurnNumber,key=s.wayBeyond20AttackActivationTurnKey();
            go(1);go(1);assert.deepEqual(plain(s.actions()),[0,0,0],vtt);
            assert.equal(s.state().localTurnNumber,number);assert.equal(s.wayBeyond20AttackActivationTurnKey(),key);
            // That turn ends. The next own turn must refresh, with or without a restatement.
            for(const restated of [true,false]) {
                if(!restated){s.wayBeyond20StartNewTurn();s.spend();}
                const used=s.wayBeyond20AttackActivationTurnKey();
                if(vtt==='fvtt') for(const [r,i] of restated?[[1,2],[2,0],[2,1]]:[[2,2],[3,0],[3,1]])
                    s.wayBeyond20ResetTurnResourcesFromRoll20({active:true,tokenId:ids[i],tokenName:i===1?'Hero':ids[i],turnKey:['c1',r,i,ids[i]].join('|'),targets:[]},'Foundry');
                else {go(2);go(0);go(1);}
                assert.deepEqual(plain(s.actions()),[1,1,1],vtt+' next own turn refreshes');
                assert.notEqual(s.wayBeyond20AttackActivationTurnKey(),used);
            }
        }
    },
    'sheet Initiative hands over as turn 1 for each tabletop': async () => {
        for(const source of ['Roll20','Foundry']) {
            const p=makePlayer(source==='Roll20'?'roll20':'fvtt'),s=openSheet(p);
            s.wayBeyond20StartCombat('D&D Beyond Initiative',true,12);
            const go=i=>s.wayBeyond20ResetTurnResourcesFromRoll20({active:true,tokenId:['orc','hero'][i],tokenName:i?'Hero':'Orc',
                turnKey:source==='Foundry'?['c1',1,i,['orc','hero'][i]].join('|'):JSON.stringify((i?['hero','orc','wolf']:['orc','wolf','hero']).map(id=>({id}))),targets:[]},source);
            go(0);go(1);assert.equal(s.state().localTurnNumber,1,source);
        }
    },
    'returning to the unfinished own turn keeps spends, and encounter end clears the backup': async () => {
        const p=makePlayer(),set=[],t=openRoll20(()=>set),s=load(t,set,openSheet(p));
        t.turns(WOLF);t.turns(HERO);s.spend();const before=plain(s.state());
        t.turns(ORC);t.turns(HERO);
        assert.deepEqual(plain(s.actions()),[0,0,0]);assert.equal(s.state().localTurnNumber,before.localTurnNumber);
        s.wayBeyond20EndCombat();assert.equal(s.state().turnEconomyBackup,undefined);
        s.wayBeyond20StartCombat('Manual Combat',true);assert.equal(s.state().turnEconomyBackup,undefined);
    },
    'Haste pools, maxima, feature grants and combat effects all restore from one independent snapshot': async () => {
        const s=openSheet(makePlayer(null));s.wayBeyond20StartCombat('Manual Combat',true);
        s.wayBeyond20BuildTurnResourceDefaults=()=>({action:1,bonusAction:1,reaction:1,movement:60,
            maxAction:1,maxBonusAction:1,maxReaction:1,maxMovement:60,maxHasteAction:1,hasteAction:1});
        const old={...s.state(),hasteAction:0,hasteAttacksRemaining:1,attacksRemaining:2,
            maxMovement:45,maxHasteAction:1,featureGrants:{x:{remaining:2}},combatActionEffects:{Dash:{used:true}}};
        const next=s.wb20BeginTurnEconomy(old);assert.equal(next.movement,60);assert.equal(next.hasteAction,1);
        assert.equal(next.attacksRemaining,0);assert.equal(next.hasteAttacksRemaining,0);
        old.featureGrants.x.remaining=999;
        const restored=s.wb20RollbackTurnEconomy(next);
        assert.equal(restored.maxMovement,45);assert.equal(restored.hasteAction,0);
        assert.equal(restored.hasteAttacksRemaining,1);assert.equal(restored.attacksRemaining,2);
        assert.deepEqual(plain(restored.featureGrants),{x:{remaining:2}});
        assert.deepEqual(plain(restored.combatActionEffects),{Dash:{used:true}});
        assert.equal(s.wb20RollbackTurnEconomy(restored),restored);
    },
    'manual new turns use the same backup and restore, without slot or HP changes': async () => {
        const p = makePlayer(null), s = openSheet(p);
        s.wayBeyond20StartCombat('Manual Combat',true);
        const spent = { ...s.state(), action:0,bonusAction:0,reaction:1,movement:7,slots:2,hp:19 };
        s.wayBeyond20SetTurnTrackerState(spent);
        s.wayBeyond20StartNewTurn();
        assert.equal(s.state().turnEconomyBackup.economy.movement,7);
        s.wayBeyond20SetTurnTrackerState(s.wb20RollbackTurnEconomy(s.state()));
        assert.equal(s.state().movement,7); assert.equal(s.state().action,0);
        assert.equal(s.wayBeyond20SpendTurnResource('reaction'),true);
        s.wayBeyond20StartNewTurn();
        assert.equal(s.state().turnEconomyBackup.economy.reaction,0);
        assert.equal(s.state().reaction,1);assert.equal(s.state().slots,2);assert.equal(s.state().hp,19);
    },
    'TaleSpire: only a followed live order confirms; an emptied order ends; another board does not inherit': async () => {
        const p = makePlayer('talespire');
        const snap = (over = {}) => ({ v: 1, campaignId: 'camp', boardId: 'board', tracking: true, order: [{ id: 'orc', name: 'Orc' }, { id: 'hero', name: 'Hero' }],
            activeIndex: 0, units: { name: 'ft', numberPerTile: 5 }, creatures: ['orc', 'hero'].map(id => ({ id, name: id, boardId: 'board', position: { x: 0, y: 0, z: 0, locId: 0 } })), ...over });
        const open = () => openSheet(p, { talespire: true });
        const a = open(); a.wb20TSApplySnapshot(snap()); assert.equal(a.live(), true); a.spend();
        const paused = open(); paused.wb20TSApplySnapshot(snap({ tracking: false })); assert.equal(paused.live(), false, 'a saved board fight is not live');
        const b = open(); b.wb20TSApplySnapshot(snap()); assert.equal(b.live(), true); assert.deepEqual(plain(b.actions()), [0, 0, 0]);
        b.wb20TSApplySnapshot(snap({ order: [], activeIndex: -1 }), true); assert.equal(b.live(), false);
        const c = open(); c.wb20TSApplySnapshot(snap({ boardId: 'elsewhere', order: [], activeIndex: -1 })); assert.equal(c.live(), false);
        assert.equal(c.sent.length, 0); c.wb20RequestLiveTurn(); assert.equal(c.sent.length, 0, 'TaleSpire already polls');
    },
    'an idle second Roll20 game cannot end or erase the fight, live or across a reload': async () => {
        const p = makePlayer(), set = [], a = openRoll20(() => set, GAME_A), idle = openRoll20(() => set, GAME_B);
        const sheet = load(a, set, openSheet(p)); a.turns(HERO); sheet.spend();
        idle.poll(); idle.restate();
        assert.equal(sheet.live(), true, 'the idle game does not end it'); assert.deepEqual(plain(sheet.actions()), [0, 0, 0]);
        a.turns(ORC); assert.equal(sheet.state().localTurnNumber, 1, 'and the fight does not restart at turn 1 refilled');
        // The reloaded sheet asks every tabletop tab. The idle one answers first, then last.
        for (const first of [true, false]) {
            const again = openSheet(p); set.splice(0, set.length, again);
            if (first) { idle.restate(); again.settle(); assert.notEqual(again.wb20SavedCombat(), null, 'a stranger does not erase the saved fight'); }
            a.restate(); idle.restate(); again.settle();
            assert.equal(again.live(), true, 'restored by its own game'); assert.deepEqual(plain(again.actions()), [0, 0, 0]);
        }
        const last = set[0]; a.world.page = false; a.poll(); assert.equal(last.live(), false, 'its own game still ends it');
    },
    'an idle second game does not lift a manual End': async () => {
        const p = makePlayer(), set = [], a = openRoll20(() => set, GAME_A), idle = openRoll20(() => set, GAME_B);
        const sheet = load(a, set, openSheet(p)); a.turns(ORC); sheet.wayBeyond20EndCombat();
        idle.poll(); idle.restate(); a.restate();
        assert.equal(sheet.live(), false, 'the ended turn stays ended');
        a.turns(WOLF); assert.equal(sheet.live(), true, 'until this game\'s turn changes');
    },
    'another game\'s fight neither redirects this one nor wins a reload by answering first': async () => {
        const p = makePlayer(), set = [], a = openRoll20(() => set, GAME_A), b = openRoll20(() => set, GAME_B);
        const sheet = load(a, set, openSheet(p)); a.turns(HERO); sheet.spend();
        b.turns(['gnoll', 'bat']); b.turns(['bat', 'gnoll']);
        assert.equal(sheet.turn().tokenId, 'hero-token', 'still this game\'s turn'); assert.equal(sheet.turn().isThisCharactersTurn, true);
        assert.deepEqual(plain(sheet.actions()), [0, 0, 0]);
        const again = openSheet(p); set.splice(0, set.length, again);
        b.restate(); assert.equal(again.live(), false, 'the other game is held, not adopted');
        a.restate(); again.settle();
        assert.equal(again.live(), true); assert.equal(again.turn().tokenId, 'hero-token'); assert.deepEqual(plain(again.actions()), [0, 0, 0]);
    },
    'when the saved game is gone, the other game is adopted after the wait; a legacy report is never held': async () => {
        const p = makePlayer(), set = [], a = openRoll20(() => set, GAME_A), b = openRoll20(() => set, GAME_B);
        const sheet = load(a, set, openSheet(p)); a.turns(HERO); sheet.spend();
        const again = openSheet(p); set.splice(0, set.length, again);
        b.turns(['gnoll', 'bat']); b.restate(); assert.equal(again.live(), false);
        again.settle(); assert.equal(again.live(), true); assert.equal(again.turn().tokenId, 'gnoll');
        assert.deepEqual(plain(again.actions()), [1, 1, 1], 'a different fight starts fresh');
        const q = makePlayer(), other = [], legacy = openRoll20(() => other);
        const plainSheet = load(legacy, other, openSheet(q)); legacy.turns(ORC); assert.equal(plainSheet.live(), true);
    },
    'the character\'s own game takes over from one that merely answered first': async () => {
        const p = makePlayer(), set = [], a = openRoll20(() => set, GAME_A), b = openRoll20(() => set, GAME_B);
        const sheet = openSheet(p); set.push(sheet);
        b.turns(['gnoll', 'bat']); assert.equal(sheet.turn().tokenId, 'gnoll');
        a.turns(ORC); assert.equal(sheet.turn().tokenId, 'orc', 'the order that includes this character wins');
        b.turns(['bat', 'gnoll']); assert.equal(sheet.turn().tokenId, 'orc', 'and is not given up again');
        a.turns(WOLF); a.turns(HERO); assert.equal(sheet.turn().isThisCharactersTurn, true);
    },
    'two Roll20 games that both hold the character never trade a confirmed fight': async () => {
        const BOTH = ['gnoll', 'hero-token'], BOTH_NEXT = ['hero-token', 'gnoll'];
        const p = makePlayer(), set = [], a = openRoll20(() => set, GAME_A), b = openRoll20(() => set, GAME_B);
        const sheet = load(a, set, openSheet(p)); a.turns(ORC); a.turns(WOLF); a.turns(HERO); sheet.spend();
        assert.equal(sheet.state().combatGame.live, true, 'its tracker was seen to move');
        b.turns(BOTH); b.turns(BOTH_NEXT); b.turns(BOTH);
        assert.equal(sheet.turn().tokenId, 'hero-token'); assert.equal(sheet.state().combatGame.game, GAME_A.game, 'ownership stays');
        assert.deepEqual(plain(sheet.actions()), [0, 0, 0], 'and the other game\'s steps do not refill this turn');
        assert.equal(sheet.state().localTurnNumber, 1);
        // Confirmation survives a reload of the sheet, whichever game answers first.
        const again = openSheet(p); set.splice(0, set.length, again);
        b.restate(); a.restate(); again.settle(); b.turns(BOTH_NEXT);
        assert.equal(again.turn().tokenId, 'hero-token'); assert.equal(again.state().combatGame.live, true);
        assert.deepEqual(plain(again.actions()), [0, 0, 0]);
    },
    'an unconfirmed first answer yields to the game that moves, and a restatement never takes a confirmed fight': async () => {
        const BOTH = ['gnoll', 'hero-token'], BOTH_NEXT = ['hero-token', 'gnoll'];
        const p = makePlayer(), set = [], a = openRoll20(() => set, GAME_A), b = openRoll20(() => set, GAME_B);
        const sheet = openSheet(p); set.push(sheet);
        a.turns(HERO); sheet.spend();
        assert.equal(sheet.state().combatGame.live, undefined, 'a first reading is only the first answer');
        b.turns(BOTH); assert.equal(sheet.state().combatGame.game, GAME_A.game, 'another first reading does not displace it');
        assert.deepEqual(plain(sheet.actions()), [0, 0, 0]);
        b.turns(BOTH_NEXT);
        assert.equal(sheet.state().combatGame.game, GAME_B.game, 'the game whose tracker moves is the live one');
        assert.equal(sheet.state().combatGame.live, true);
        a.turns(ORC); a.turns(WOLF);
        assert.equal(sheet.state().combatGame.game, GAME_B.game, 'and once confirmed it is not traded back');
        assert.equal(sheet.turn().tokenId, 'hero-token');
        // A confirmed fight without this character: the character's own game takes over when it moves, not when it restates.
        const q = makePlayer(), other = [], c = openRoll20(() => other, GAME_A), d = openRoll20(() => other, GAME_B);
        const second = openSheet(q); other.push(second);
        d.turns(['gnoll', 'bat']); d.turns(['bat', 'gnoll']); assert.equal(second.state().combatGame.live, true);
        c.turns(HERO); c.restate(); assert.equal(second.turn().tokenId, 'bat', 'a leftover order is not evidence');
        c.turns(ORC); assert.equal(second.turn().tokenId, 'orc', 'its own step is');
    },
    'the same game in a new tab, or the same encounter under a new title, is still the owner': async () => {
        const p = makePlayer(), set = [], a = openRoll20(() => set, GAME_A);
        const sheet = load(a, set, openSheet(p)); a.turns(HERO); sheet.spend();
        const reopened = openRoll20(() => set, { tabId: 9, game: GAME_A.game }); reopened.turns(ORC);
        assert.equal(sheet.turn().tokenId, 'orc', 'same title, new tab');
        assert.deepEqual(plain(sheet.state().combatGame), { tabId: 9, game: GAME_A.game, live: true });
        // Token ids are unique to a game, so the identical encounter is that game even if its title changed.
        const again = openSheet(p); set.splice(0, set.length, again);
        const renamed = openRoll20(() => set, { tabId: 12, game: 'roll20||Renamed' }); renamed.turns(ORC);
        assert.equal(again.live(), true, 'the identical encounter confirms itself at once, not after a wait');
        assert.deepEqual(plain(again.actions()), [0, 0, 0]);
        const idle = openRoll20(() => set, GAME_B); idle.poll(); assert.equal(again.live(), true, 'a stranger still cannot end it');
        renamed.world.page = false; renamed.poll(); assert.equal(again.live(), false, 'its own game can');
    },
    'Roll20 custom tracker lines are turns, so a lone token gets its next turn': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set);
        const hero = { id: 'hero-token', pr: 12, _pageid: 'map' }, mob = { id: '-1', pr: 8, custom: 'Monsters' };
        const sheet = load(t, set, openSheet(p)); t.order([hero, mob]); sheet.spend();
        t.order([mob, hero]);
        assert.equal(sheet.turn().isThisCharactersTurn, false, 'the custom line is somebody else\'s turn');
        assert.equal(sheet.turn().tokenId, 'custom:Monsters'); assert.deepEqual(plain(sheet.actions()), [0, 0, 0]);
        t.order([hero, mob]);
        assert.equal(sheet.turn().isThisCharactersTurn, true); assert.deepEqual(plain(sheet.actions()), [1, 1, 1]);
        assert.equal(sheet.state().localTurnNumber, 2);
    },
    'a custom tracker label named like the character is a turn in the order, never their own turn': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set);
        const hero = { id: 'hero-token', pr: 12, _pageid: 'map' }, label = { id: '-1', pr: 8, custom: 'Hero' }, orc = { id: 'orc', pr: 5, _pageid: 'map' };
        const sheet = load(t, set, openSheet(p)); t.order([hero, label, orc]); sheet.spend();
        t.order([label, orc, hero]);
        assert.equal(sheet.turn().tokenId, 'custom:Hero', 'the label is the current turn');
        assert.equal(sheet.turn().isThisCharactersTurn, false, 'but not this character\'s');
        assert.deepEqual(plain(sheet.actions()), [0, 0, 0], 'so nothing refreshes');
        assert.equal(sheet.state().localTurnNumber, 1);
        assert.ok(!JSON.stringify([p.store['waybeyond20-roll20-token-id'], p.store['waybeyond20-roll20-token-ids']]).includes('custom:'),
            'and no token id is learned from it');
        assert.deepEqual(plain(p.store['waybeyond20-roll20-token-ids']), ['hero-token'], 'the real token was learned by name');
        t.order([orc, hero, label]); t.order([hero, label, orc]);
        assert.equal(sheet.turn().isThisCharactersTurn, true); assert.deepEqual(plain(sheet.actions()), [1, 1, 1]);
        assert.equal(sheet.state().localTurnNumber, 2);
        // One step back from the hero lands on the orc; the label still counts as a place in the order.
        sheet.spend(); t.order([orc, hero, label]);
        assert.equal(sheet.state().localTurnNumber, 1, 'a rewind past the label is still a rewind');
        for (const line of [{ tokenId: 'custom:Hero', name: 'Hero', custom: 'Hero' }, { key: '-1', tokenName: 'Hero' }])
            assert.equal(sheet.wb20TurnOrderHasCharacter([line], 'Roll20'), false, 'a label does not put the character in an order');
        assert.equal(sheet.wb20TurnOrderHasCharacter([{ tokenId: 'x9', name: 'Hero' }], 'Roll20'), true);
    },
    'two quick steps with three combatants arrive one at a time through Roll20 change events': async () => {
        const p = makePlayer(), set = [], t = openRoll20(() => set, null, true);
        const sheet = load(t, set, openSheet(p)); t.turns(HERO); sheet.spend(); t.turns(ORC);
        // Two advances inside one poll interval. Merged, [orc,wolf,hero] -> [hero,orc,wolf] is also one step back.
        t.step(WOLF); t.step(HERO); t.poll();
        assert.equal(sheet.turn().isThisCharactersTurn, true); assert.deepEqual(plain(sheet.actions()), [1, 1, 1], 'the new own turn refreshes');
        assert.equal(sheet.state().localTurnNumber, 2);
        // One real step back, from the hero to the wolf, is still a rollback to the turn before.
        sheet.wayBeyond20SetTurnTrackerState({ ...sheet.state(), action: 0 }); t.step(WOLF);
        assert.equal(sheet.state().localTurnNumber, 1); assert.deepEqual(plain(sheet.actions()), [0, 0, 0]);
        t.step(HERO); assert.deepEqual(plain(sheet.actions()), [1, 1, 1]); assert.equal(sheet.state().localTurnNumber, 2);
    },
    'Foundry: an idle second world cannot end or erase the fight, live or across a reload': async () => {
        const p = makePlayer('fvtt'), sheet = openSheet(p);
        sheet.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c1', 1, 0, 'h', ['h', 'o'], true), 'Foundry', { ...WORLD_A }); sheet.spend();
        sheet.wayBeyond20ResetTurnResourcesFromRoll20({ active: false, targets: [] }, 'Foundry', { ...WORLD_B });
        assert.equal(sheet.live(), true, 'the idle world does not end it'); assert.deepEqual(plain(sheet.actions()), [0, 0, 0]);
        for (const first of [true, false]) {
            const again = openSheet(p);
            if (first) { again.wayBeyond20ResetTurnResourcesFromRoll20({ active: false, targets: [] }, 'Foundry', { ...WORLD_B });
                assert.notEqual(again.wb20SavedCombat(), null, 'a stranger does not erase the saved fight'); }
            again.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c1', 1, 0, 'h', ['h', 'o']), 'Foundry', { ...WORLD_A });
            again.wayBeyond20ResetTurnResourcesFromRoll20({ active: false, targets: [] }, 'Foundry', { ...WORLD_B }); again.settle();
            assert.equal(again.live(), true, 'restored by its own world'); assert.deepEqual(plain(again.actions()), [0, 0, 0]);
            assert.equal(again.state().combatGame.live, true, 'still confirmed');
        }
        const last = openSheet(p); last.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c1', 1, 0, 'h', ['h', 'o']), 'Foundry', { ...WORLD_A });
        last.wayBeyond20ResetTurnResourcesFromRoll20({ active: false, targets: [] }, 'Foundry', { ...WORLD_A });
        assert.equal(last.live(), false, 'its own world still ends it');
    },
    'Foundry: another world\'s combat neither redirects this one nor wins a reload; a gone world is replaced after the wait': async () => {
        const p = makePlayer('fvtt'), sheet = openSheet(p);
        sheet.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c1', 1, 0, 'h', ['h', 'o'], true), 'Foundry', { ...WORLD_A }); sheet.spend();
        sheet.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c9', 1, 0, 'x', ['x', 'y'], true), 'Foundry', { ...WORLD_B });
        sheet.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c9', 1, 1, 'y', ['x', 'y'], true), 'Foundry', { ...WORLD_B });
        assert.equal(sheet.turn().tokenId, 'h', 'still this world\'s turn'); assert.deepEqual(plain(sheet.actions()), [0, 0, 0]);
        const again = openSheet(p);
        again.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c9', 1, 1, 'y', ['x', 'y']), 'Foundry', { ...WORLD_B });
        assert.equal(again.live(), false, 'the other world is held, not adopted');
        again.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c1', 1, 0, 'h', ['h', 'o']), 'Foundry', { ...WORLD_A }); again.settle();
        assert.equal(again.turn().tokenId, 'h'); assert.deepEqual(plain(again.actions()), [0, 0, 0]);
        const gone = openSheet(p);
        gone.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c9', 1, 1, 'y', ['x', 'y']), 'Foundry', { ...WORLD_B });
        assert.equal(gone.live(), false); gone.settle();
        assert.equal(gone.turn().tokenId, 'y', 'adopted after the wait'); assert.deepEqual(plain(gone.actions()), [1, 1, 1], 'as a new fight');
    },
    'Foundry: two worlds that both hold the character never trade a confirmed fight; an unconfirmed one yields to the world that moves': async () => {
        const p = makePlayer('fvtt'), sheet = openSheet(p);
        sheet.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c1', 1, 0, 'h', ['h', 'o'], true), 'Foundry', { ...WORLD_A }); sheet.spend();
        sheet.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c2', 1, 0, 'o', ['o', 'h'], true), 'Foundry', { ...WORLD_B });
        sheet.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c2', 1, 1, 'h', ['o', 'h'], true), 'Foundry', { ...WORLD_B });
        assert.equal(sheet.state().combatGame.game, WORLD_A.game, 'the same world name on another host is another game, and does not take over');
        assert.equal(sheet.turn().turnKey, 'c1|1|0|h'); assert.deepEqual(plain(sheet.actions()), [0, 0, 0]);
        assert.equal(sheet.state().localTurnNumber, 1);
        const q = makePlayer('fvtt'), second = openSheet(q);
        second.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c1', 1, 0, 'h', ['h', 'o']), 'Foundry', { ...WORLD_A }); second.spend();
        assert.equal(second.state().combatGame.live, undefined, 'a first reading is only the first answer');
        second.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c2', 1, 0, 'o', ['o', 'h']), 'Foundry', { ...WORLD_B });
        assert.equal(second.state().combatGame.game, WORLD_A.game, 'another first reading does not displace it');
        second.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c2', 1, 1, 'h', ['o', 'h'], true), 'Foundry', { ...WORLD_B });
        assert.equal(second.state().combatGame.game, WORLD_B.game, 'the world whose combat moves is the live one');
        assert.equal(second.state().combatGame.live, true); assert.deepEqual(plain(second.actions()), [1, 1, 1]);
        second.spend();
        second.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c1', 1, 1, 'o', ['h', 'o'], true), 'Foundry', { ...WORLD_A });
        assert.equal(second.state().combatGame.game, WORLD_B.game, 'and once confirmed it is not traded back');
        assert.deepEqual(plain(second.actions()), [0, 0, 0]);
    },
    'Foundry: the character\'s own world takes over from one that answered first; the same world in a new tab stays the owner': async () => {
        const p = makePlayer('fvtt'), sheet = openSheet(p);
        sheet.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c9', 1, 0, 'x', ['x', 'y']), 'Foundry', { ...WORLD_B });
        assert.equal(sheet.turn().tokenId, 'x');
        sheet.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c1', 1, 1, 'o', ['h', 'o']), 'Foundry', { ...WORLD_A });
        assert.equal(sheet.turn().tokenId, 'o', 'the order that includes this character wins');
        sheet.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c9', 1, 1, 'y', ['x', 'y'], true), 'Foundry', { ...WORLD_B });
        assert.equal(sheet.turn().tokenId, 'o', 'and is not given up again');
        sheet.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c1', 2, 0, 'h', ['h', 'o'], true), 'Foundry', { tabId: 30, game: WORLD_A.game });
        assert.equal(sheet.turn().isThisCharactersTurn, true, 'same world, new tab');
        assert.deepEqual(plain(sheet.state().combatGame), { tabId: 30, game: WORLD_A.game, live: true }); sheet.spend();
        // The same combat id is that combat even if the tab and the world title both changed.
        const again = openSheet(p);
        again.wayBeyond20ResetTurnResourcesFromRoll20(fturn('c1', 2, 0, 'h', ['h', 'o']), 'Foundry', { tabId: 40, game: 'fvtt|a.example|Renamed' });
        assert.equal(again.live(), true, 'confirmed at once, not after a wait'); assert.deepEqual(plain(again.actions()), [0, 0, 0]);
        again.wayBeyond20ResetTurnResourcesFromRoll20({ active: false, targets: [] }, 'Foundry', { ...WORLD_B });
        assert.equal(again.live(), true, 'a stranger still cannot end it');
        again.wayBeyond20ResetTurnResourcesFromRoll20({ active: false, targets: [] }, 'Foundry', { tabId: 40, game: 'fvtt|a.example|Renamed' });
        assert.equal(again.live(), false, 'its own world can');
    },
    'the background names the sending game, and a named destination hears only that game': async () => {
        const utils = read('src/common/utils.js');
        const at = backgroundSource.indexOf('request.action == "waybeyond20-turn-update"'); assert.ok(at > 0, 'update branch');
        const body = backgroundSource.slice(backgroundSource.indexOf('{', at) + 1, backgroundSource.indexOf('} else if', at));
        const run = (limit, tab) => { const out = [];
            const c = vm.createContext({ URL, settings: { 'vtt-tab': limit }, sender: tab ? { tab } : {}, out,
                ROLL20_URL: '*://app.roll20.net/editor/*', ROLL20_URL_NO_SLASH: '*://app.roll20.net/editor',
                sendResponse() {}, sendMessageToBeyond: m => out.push(m) });
            vm.runInContext(['urlMatches', 'roll20Title', 'fvttTitle', 'isRoll20'].map(n => fn(utils, n)).join('\n') +
                fn(backgroundSource, 'wb20TurnOrigin') + fn(backgroundSource, 'wb20TurnOriginAllowed') +
                '\n(function(request){' + body + '})({action:"waybeyond20-turn-update",current:{active:false}});', c);
            return out.map(m => m.origin || null); };
        const a = { id: 5, url: 'https://app.roll20.net/editor/', title: 'Game A | Roll20' }, b = { id: 6, url: 'https://app.roll20.net/editor/', title: 'Game B | Roll20' };
        const world = { id: 7, url: 'https://table.example/game', title: 'Old Keep \u2022 Foundry Virtual Tabletop' };
        assert.deepEqual(plain(run(null, a)), [{ tabId: 5, game: 'roll20||Game A' }], 'Automatic hears every game, each named');
        assert.deepEqual(plain(run(null, world)), [{ tabId: 7, game: 'fvtt|table.example|Old Keep' }]);
        assert.deepEqual(plain(run({ id: 0, title: null, vtt: 'roll20' }, b)), [{ tabId: 6, game: 'roll20||Game B' }], 'all Roll20 games');
        assert.equal(run({ id: 5, title: 'Game A', vtt: 'roll20' }, b).length, 0, 'the unselected game is not forwarded');
        assert.equal(run({ id: 5, title: 'Game A', vtt: 'roll20' }, a).length, 1);
        assert.equal(run({ id: 99, title: 'Game A', vtt: 'roll20' }, a).length, 1, 'the selected game reopened in a new tab');
        assert.equal(run({ id: 5, title: 'Game A', vtt: 'roll20' }, world).length, 1, 'the other tabletop is left to the sheet');
        assert.deepEqual(run(null, null), [null], 'no tab, no stamp, still delivered');
        const twin = { id: 8, url: 'https://other.example/game', title: 'Old Keep \u2022 Foundry Virtual Tabletop' };
        const mill = { id: 9, url: 'https://table.example/game', title: 'Mill \u2022 Foundry Virtual Tabletop' };
        assert.deepEqual(plain(run(null, twin)), [{ tabId: 8, game: 'fvtt|other.example|Old Keep' }], 'the same world name on another host is another game');
        assert.equal(run({ id: 7, title: 'Old Keep', vtt: 'fvtt' }, world).length, 1, 'the selected Foundry world');
        assert.equal(run({ id: 7, title: 'Old Keep', vtt: 'fvtt' }, mill).length, 0, 'an unselected Foundry world is not forwarded');
        assert.equal(run({ id: 0, title: null, vtt: 'fvtt' }, mill).length, 1, 'all Foundry worlds');
        assert.equal(run({ id: 7, title: 'Old Keep', vtt: 'fvtt' }, a).length, 1, 'Roll20 is left to the sheet');
    },
    'the request reaches only the chosen tabletop': async () => {
        const at = backgroundSource.indexOf('"waybeyond20-turn-request"'); assert.ok(at > 0, 'request branch');
        const body = backgroundSource.slice(backgroundSource.indexOf('{', at) + 1, backgroundSource.indexOf('} else if', at));
        const run = vtt => { const out = []; vm.runInNewContext(body, { settings: { 'vtt-tab': vtt && { vtt } }, request: {}, sendResponse() {},
            sendMessageToRoll20: () => out.push('roll20'), sendMessageToFVTT: () => out.push('fvtt') }); return out.join(); };
        assert.equal(run('roll20'), 'roll20'); assert.equal(run('fvtt'), 'fvtt'); assert.equal(run(null), 'roll20,fvtt'); assert.equal(run('talespire'), '');
    }
};
(async () => {
    let failed = 0;
    const selected=Object.entries(cases).filter(([name])=>!process.env.WB20_COMBAT_CASE || new RegExp(process.env.WB20_COMBAT_CASE).test(name));
    for (const [name, run] of selected) {
        try { await run(); console.log('  PASS ' + name); }
        catch (error) { failed++; console.log('  FAIL ' + name + ': ' + String(error.message).split('\n')[0]); if (process.env.TRACE) console.log(error.stack); }
    }
    console.log(`${failed ? 'FAIL' : 'PASS'} combat lifecycle: ${selected.length - failed}/${selected.length}`);
    process.exitCode = failed ? 1 : 0;
})();
