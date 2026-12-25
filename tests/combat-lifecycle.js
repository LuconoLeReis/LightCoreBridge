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
    'wb20ResumeSavedCombat', 'wb20OfferSavedCombat', 'wb20RequestLiveTurn', 'wb20SameEncounter', 'wb20BeginTurnEconomy', 'wb20RollbackTurnEconomy', 'wb20ApplyTurnEconomy', 'wb20TurnObservation', 'wb20TurnUseKey', 'wb20FoundryTurnPosition', 'wb20TurnSteppedBack', 'wb20Roll20Order'];
const SHEET = ['wayBeyond20GetTurnTrackerState', 'wayBeyond20TurnTrackerStateEquals', 'wayBeyond20SetTurnTrackerState',
    'wayBeyond20NormalizeTurnTrackerState', 'wayBeyond20HasActiveCombatState', 'wayBeyond20StartCombat', 'wayBeyond20StartNewTurn',
    'wayBeyond20EndCombat', 'wayBeyond20OpenCombatWindow', 'wayBeyond20ResetTurnResourcesFromRoll20', 'wayBeyond20SpendTurnResource', 'wayBeyond20AttackActivationTurnKey'];

const chain = new Proxy(function () {}, { get: (_t, key) => key === '0' ? { outerHTML: '' } : () => chain, apply: () => chain });
function makePlayer(vtt = 'roll20') {
    return { store: {}, vtt };
}
function openSheet(player, { answer = null, talespire = false } = {}) {
    clock += 60000;
    const sent = [], prompts = [];
    const c = vm.createContext({
        console, Date: FakeDate, $: chain, sent, prompts, setInterval: () => 0,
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
        'wayBeyond20LastObservedRoll20TokenId="",wayBeyond20LastObservedRoll20WasCharacter=false;', c);
    const economy = /^const (WB20_TURN_ECONOMY = \[[^\]]*\];)/m.exec(sheetSource);
    if (economy) vm.runInContext('var ' + economy[1], c);
    if (talespire) vm.runInContext(read('src/dndbeyond/content-scripts/talespire.js'), c);
    vm.runInContext(HELPERS.map(n => fn(sheetSource, n, true)).join('\n') + '\n' + SHEET.map(n => fn(sheetSource, n)).join('\n'), c);
    vm.runInContext(fn(read('src/dndbeyond/content-scripts/attack-followups.js'),'wayBeyond20SavageOfferKey'),c);
    c.state = () => c.wayBeyond20GetTurnTrackerState();
    c.live = () => c.wayBeyond20HasActiveCombatState(c.state());
    c.spend = () => c.wayBeyond20SetTurnTrackerState({ ...c.state(), action: 0, bonusAction: 0, reaction: 0 });
    c.actions = () => [c.state().action, c.state().bonusAction, c.state().reaction];
    clock += 1000;
    return c;
}
// The Roll20 tab outlives sheet reloads, so its duplicate filter keeps its memory.
function openRoll20(sheets) {
    const world = { order: '', page: 'map' };
    const c = vm.createContext({ console,
        Campaign: { get: key => key === 'turnorder' ? world.order : world.page, activePage: () => ({ id: 'map' }) },
        document: { readyState: 'complete', getElementById: () => null },
        wayBeyond20GetGraphicName: id => id === 'hero-token' ? 'Hero' : 'Monster ' + id,
        wayBeyond20ReadTurnOrderTargets: order => order.map(e => ({ key: e.id, tokenId: e.id })),
        sendCustomEvent: (_name, args) => sheets().forEach(s => s.wayBeyond20ResetTurnResourcesFromRoll20(args[0].current, 'Roll20')) });
    vm.runInContext('var wayBeyond20LastTurnOrderKey="",wayBeyond20TurnOrderMonitorId=1;' +
        ['wayBeyond20ReadCurrentTurn', 'wayBeyond20PollCurrentTurn'].map(n => fn(roll20Source, n)).join('\n') + fn(roll20Source, 'wayBeyond20RestateCurrentTurn', true), c);
    return { world, poll: () => { clock += 1000; c.wayBeyond20PollCurrentTurn(); },
        turns: ids => { world.order = JSON.stringify(ids.map(id => ({ id, pr: 10, _pageid: 'map' }))); clock += 1000; c.wayBeyond20PollCurrentTurn(); },
        // The page script answers a sheet's request. An older build has no request to answer.
        restate: () => c.wayBeyond20RestateCurrentTurn?.() };
}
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
        assert.equal(s.state().action,0,'rewind past unpublished custom counter restores backup');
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
