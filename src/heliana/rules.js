// Heliana's Guide to Monster Hunting, Part 1 (D&D Beyond).
// Mechanics only. Component availability, recipe rows and discretionary outcomes
// come from the book and the table, separately from these calculations.
const helianaSkills = Object.freeze({
    Aberration: 'Arcana', Beast: 'Survival', Celestial: 'Religion', Construct: 'Investigation',
    Dragon: 'Survival', Elemental: 'Arcana', Fey: 'Arcana', Fiend: 'Religion',
    Giant: 'Medicine', Humanoid: 'Medicine', Monstrosity: 'Survival', Ooze: 'Nature',
    Plant: 'Nature', Undead: 'Medicine'
});
const helianaSizes = Object.freeze({
    Tiny: [5, 0], Small: [10, 1], Medium: [15, 2], Large: [30, 4], Huge: [120, 6], Gargantuan: [720, 10]
});
const helianaRitualTypes = ['Aberration', 'Celestial', 'Elemental', 'Fey', 'Fiend'];
const helianaEssences = [
    {cr: 0, name: '', rarity: 'Common', dc: 12, hours: [0.5, 1, 2], boons: 0},
    {cr: 3, name: 'Frail', rarity: 'Uncommon', componentDC: 25, dc: 15, hours: [4, 10, 20], boons: 1},
    {cr: 7, name: 'Robust', rarity: 'Rare', componentDC: 30, dc: 18, hours: [20, 40, 80], boons: 2},
    {cr: 12, name: 'Potent', rarity: 'Very Rare', componentDC: 35, dc: 21, hours: [80, 160, 320], boons: 3},
    {cr: 18, name: 'Mythic', rarity: 'Legendary', componentDC: 40, dc: 25, hours: [320, 640, 1280], boons: 3},
    {cr: 25, name: 'Deific', rarity: 'Artifact', componentDC: 50, dc: 30, hours: [50000, 100000, 200000], boons: 3}
];
const helianaManufacturing = Object.freeze({
    'Adventuring gear': [11, 2], 'Ammunition (20)': [13, 1],
    'Padded, hide, or shield': [13, 8], 'Leather, chain shirt, or ring mail': [15, 16],
    'Chain mail': [16, 32], 'Studded leather or scale mail': [17, 24],
    'Breastplate or splint': [18, 40], 'Half plate': [19, 80], 'Plate': [20, 200],
    Instrument: [15, 16], 'Potion base': [15, 2], Ring: [15, 8], 'Rod, staff, or wand': [17, 8],
    'Spell scroll base': [15, 2], 'Simple weapon': [14, null], 'Martial weapon': [17, null],
    'Magitech firearm': [19, null], 'Wondrous item': [15, 8]
});

function helianaHarvestEssence(cr) {
    if (!Number.isFinite(cr) || cr < 3) return null;
    return helianaEssences.findLast(row => cr >= row.cr);
}

function helianaHelperBonus(proficiency, trained) {
    if (!Number.isSafeInteger(proficiency) || proficiency < 0) throw Error('Enter the helper’s proficiency bonus.');
    return trained ? proficiency : Math.floor(proficiency / 2);
}

function helianaHarvestThresholds(units) {
    let dc = 0;
    return units.map(unit => {
        if (!unit.name.trim() || !Number.isSafeInteger(unit.dc) || unit.dc < 1)
            throw Error('Each part needs a name and its Component DC.');
        dc += unit.dc;
        return {...unit, harvestDC: dc};
    });
}

function helianaResolveHarvest({units, assessment, carving, helpers, size, seconds, uninterrupted}) {
    if (!Object.hasOwn(helianaSizes, size)) throw Error('Select the creature’s size.');
    if (!Number.isSafeInteger(assessment) || !Number.isSafeInteger(carving))
        throw Error('Enter both completed check totals.');
    if (!units.length) throw Error('Add the parts in the order they will be harvested.');
    if (helpers.length > helianaSizes[size][1]) throw Error('That exceeds the size-based limit on helpers.');
    if (!Number.isFinite(seconds) || seconds < 0) throw Error('Enter the in-game seconds from death to the start of harvesting.');
    const total = assessment + carving + helpers.reduce((sum, h) => sum + helianaHelperBonus(h.proficiency, h.trained), 0);
    const available = seconds <= 60 && uninterrupted;
    let previous = 0;
    const outcomes = helianaHarvestThresholds(units).map(unit => {
        const outcome = !available ? 'Degraded' : total >= unit.harvestDC ? 'Recovered' :
            total > previous ? 'Started, unfinished' : 'Unstarted';
        previous = unit.harvestDC;
        return {...unit, outcome};
    });
    return {total, available, outcomes};
}

function helianaQuirks(total, dc, kind, essenceIndex = 0) {
    if (!Number.isSafeInteger(total) || !Number.isSafeInteger(dc)) throw Error('Enter the check total and DC.');
    if (!['manufacture', 'enchant', 'cook'].includes(kind) || !helianaEssences[essenceIndex])
        throw Error('Choose a valid crafting method and essence.');
    const margin = total - dc;
    const destroyed = kind !== 'cook' && margin <= -13;
    const flaws = destroyed ? 0 : margin <= -13 ? 4 : margin <= -9 ? 3 : margin <= -5 ? 2 : margin < 0 ? 1 : 0;
    const earnedBoons = margin >= 13 ? 3 : margin >= 9 ? 2 : margin >= 5 ? 1 : 0;
    const cap = kind === 'enchant' ? helianaEssences[essenceIndex].boons : kind === 'cook' ? Math.max(0, essenceIndex - 1) : 3;
    return {margin, destroyed, flaws, boons: Math.min(cap, earnedBoons)};
}

function helianaWeightedCheck(shifts) {
    let hours = 0, weighted = 0;
    for (const shift of shifts) {
        if (!Number.isFinite(shift.hours) || shift.hours <= 0 || !Number.isSafeInteger(shift.total))
            throw Error('Each crafter needs work hours and a completed check total.');
        hours += shift.hours;
        weighted += shift.hours * shift.total;
    }
    if (!hours) throw Error('Enter at least one crafter’s completed check.');
    return Math.floor(weighted / hours);
}

if (typeof module !== 'undefined') module.exports = {
    helianaSkills, helianaSizes, helianaRitualTypes, helianaEssences, helianaManufacturing, helianaHarvestEssence,
    helianaHelperBonus, helianaHarvestThresholds, helianaResolveHarvest, helianaQuirks, helianaWeightedCheck
};
