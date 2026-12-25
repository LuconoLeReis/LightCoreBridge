const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const c=vm.createContext({RollType:{NORMAL:0}});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/dndbeyond/content-scripts/magic-missile.js'),'utf8'),c);
let cases=0;
for(let level=1;level<=9;level++){
 assert.equal(c.wb20MissileCount(level),level+2);
 assert.equal(c.wb20MissileAllocation(level,[{name:'Ogre',missiles:level+2}]).total,level+2);cases++;
}
for(const level of [0,10,-1,null,'3',2.5]){assert.equal(c.wb20MissileCount(level),null);cases++;}
for(const groups of [[],[{missiles:2}],[{missiles:4}],[{missiles:0},{missiles:3}],[{missiles:-1},{missiles:4}],[{missiles:1.5},{missiles:1.5}]]){assert.equal(c.wb20MissileAllocation(1,groups),null);cases++;}
let allocation=c.wb20MissileAllocation(3,[{name:'Ogre',missiles:4},{name:'Goblin',missiles:1}]);
assert.deepEqual(JSON.parse(JSON.stringify(allocation.groups)),[{name:'Ogre',missiles:4},{name:'Goblin',missiles:1}]);cases++;
let args={damages:['1d4+1','2'], 'damage-types':['Force','Custom'],rollCritical:true};
assert.equal(c.wb20MissileApply(args,allocation),true);
assert.deepEqual(Array.from(args.damages),['4d4+4','1d4+1','2']);assert.equal(args.rollAttack,false);assert.equal(args.rollDamage,true);assert.equal(args.rollCritical,false);cases++;
args={damages:['3d4+3'], 'damage-types':['Force']};assert.equal(c.wb20MissileApply(args,allocation),false);assert.equal(args.damages[0],'3d4+3');cases++;
const rules='You create three glowing darts of magical force. Each dart strikes a creature of your choice that you can see within range. A dart deals 1d4 + 1 Force damage to its target. The darts all strike simultaneously, and you can direct them to hit one creature or several. The spell creates one more dart for each spell slot level above 1.';
for(const name of ['Different name','Not a spell name','Custom *']){assert.equal(c.wb20SpellRuleIdentity(name,rules),'Magic Missile');cases++;}
assert.equal(c.wb20SpellRuleIdentity('Different name',rules.replace('strikes','hits').replace('spell slot','slot')),'Magic Missile');cases++;
assert.equal(c.wb20SpellRuleIdentity('Different name','aka Magic Missile. 1d4+1 force damage.'),null);cases++;
assert.equal(c.wb20SpellRuleIdentity('Jim’s Magic Missile','Three attacks deal force damage.'),null);cases++;
console.log('PASS Magic Missile allocation/identity: '+cases+' cases; arbitrary splits, named/renamed native rules, false aliases excluded, grouped damage and no critical.');
