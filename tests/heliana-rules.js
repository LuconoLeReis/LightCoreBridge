const assert = require('node:assert/strict');
const {helianaResolveHarvest, helianaHarvestEssence, helianaQuirks, helianaWeightedCheck} = require('../src/heliana/rules');

const harvest = {
    units: [{name:'Claw',dc:5},{name:'Hide',dc:10},{name:'Fang',dc:15}],
    assessment:7, carving:8, helpers:[], size:'Medium', seconds:59, uninterrupted:true
};
const outcomes = data => helianaResolveHarvest({...harvest,...data}).outcomes.map(part=>part.outcome);
assert.deepEqual(outcomes({}), ['Recovered','Recovered','Unstarted']);
assert.deepEqual(outcomes({assessment:8}), ['Recovered','Recovered','Started, unfinished']);
assert.deepEqual(outcomes({seconds:61}), ['Degraded','Degraded','Degraded']);
assert.deepEqual(outcomes({uninterrupted:false}), ['Degraded','Degraded','Degraded']);
assert.equal(helianaResolveHarvest({...harvest,helpers:[{proficiency:3,trained:true},{proficiency:3,trained:false}]}).total,19);
assert.throws(()=>outcomes({size:'Tiny',helpers:[{proficiency:2,trained:true}]}), /limit/);
assert.equal(helianaHarvestEssence(2),null);
for (const [cr,name] of [[3,'Frail'],[7,'Robust'],[12,'Potent'],[18,'Mythic'],[25,'Deific']])
    assert.equal(helianaHarvestEssence(cr).name,name);
assert.equal(helianaWeightedCheck([{hours:1,total:16},{hours:3,total:19}]),18);
for (const [margin,flaws,boons] of [[-12,3,0],[-9,3,0],[-8,2,0],[-5,2,0],[-4,1,0],[-1,1,0],[0,0,0],[4,0,0],[5,0,1],[9,0,2],[13,0,3]]) {
    assert.deepEqual(helianaQuirks(20+margin,20,'manufacture'),{margin,destroyed:false,flaws,boons});
}
assert.equal(helianaQuirks(7,20,'enchant').destroyed,true);
assert.equal(helianaQuirks(7,20,'cook',1).flaws,4);
assert.equal(helianaQuirks(35,20,'cook',2).boons,1);
assert.equal(helianaQuirks(35,20,'enchant',2).boons,2);
console.log('PASS Heliana harvesting, essence, crafting averages and quirk boundaries');
