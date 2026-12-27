// Loads the combat lifecycle helpers from character.js for tests that extract single functions.
// Tests that begin in the middle of a fight pass pageStart 0: their combat started on this page.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const NAMES = ['wb20CombatRecordKey', 'wb20ConfirmCombat', 'wb20CombatIsConfirmed', 'wb20SavedCombat', 'wb20ReadStoredTurnState',
    'wb20ResumeSavedCombat', 'wb20OfferSavedCombat', 'wb20RequestLiveTurn', 'wb20SameEncounter', 'wb20BeginTurnEconomy', 'wb20RollbackTurnEconomy', 'wb20ApplyTurnEconomy', 'wb20TurnObservation', 'wb20TurnUseKey', 'wb20FoundryTurnPosition', 'wb20TurnSteppedBack', 'wb20Roll20Order',
    'wb20SameTurnGame', 'wb20IsCustomTurnId', 'wb20TurnOrderHasCharacter'];
module.exports = function combatSource({ pageStart = 0 } = {}) {
    const source = fs.readFileSync(path.join(__dirname, '../src/dndbeyond/content-scripts/character.js'), 'utf8');
    const parts = NAMES.map(name => {
        const match = new RegExp('^(?:async )?function ' + name + '\\(', 'm').exec(source);
        assert.ok(match, name);
        const tail = source.slice(match.index), end = /^}/m.exec(tail);
        return tail.slice(0, end.index + 1);
    });
    const economy = /^const (WB20_TURN_ECONOMY = \[[^\]]*\];)/m.exec(source);
    assert.ok(economy, 'economy fields');
    return `var ${economy[1]} var wb20CombatPageStart = ${pageStart === null ? 'Date.now()' : pageStart}; var wb20ConfirmedCombats = new Set(); var wb20LiveTurnRequested = ""; var wb20HeldForeignTurn = 0;\n` + parts.join('\n') + '\n';
};
