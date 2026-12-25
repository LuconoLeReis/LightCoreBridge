const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {fixture,form}=require('./shared-resources');
function setup(){
 const c=fixture(['Extra Attack']);
 for(const name of ['combat-actions.js','quick-list.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/dndbeyond/content-scripts',name),'utf8'),c);
 c.settings['waybeyond20-all-actions']=true;
 c.wayBeyond20EscapeFollowupText=s=>String(s);c.wayBeyond20GetCurrentDisplayedSpeed=()=>30;
 return c;
}
(async()=>{
 let c=setup();c.forms.push(form({details:'Training target'}));
 assert.equal(await c.wb20QuickTakeStandard('Grapple'),true);
 assert.equal(c.state.action,0);assert.equal(c.state.attacksRemaining,1,'first maneuver purchases normal two-attack pool and uses one');
 c.forms.push(form({details:''}));await c.wb20QuickTakeStandard('Shove');
 assert.equal(c.state.action,0);assert.equal(c.state.attacksRemaining,0,'second maneuver shares the original Action');
 assert.equal(c.sent.length,2);assert.equal(c.sent[0].type,'trait');assert.equal(c.sent[0].name,'Grapple');
 c=setup();assert.equal(await c.wb20QuickTakeStandard('Grapple'),false);assert.equal(c.state.action,1,'cancel preserves Action');
 c=setup();c.fail=true;c.forms.push(form({details:''}));assert.equal(await c.wb20QuickTakeStandard('Shove'),false);
 assert.equal(c.state.action,1);assert.equal(c.state.attacksRemaining,0,'failed send creates no attacks and spends nothing');
 c=setup();c.forms.push(form({details:''}));await c.wb20QuickTakeStandard('Dash');
 assert.equal(c.state.action,0);assert.equal(c.state.movement,30,'Dash forwards to real existing action helper');
 c=setup();c.forms.push(form({details:'If the guard approaches, pull the lever.'}));await c.wb20QuickTakeStandard('Ready');
 assert.equal(c.state.action,0);assert.equal(c.state.reaction,1);assert.equal(c.state.attacksRemaining,0,'Ready records only the current Action, not a future Reaction or an Attack pool');
 c=setup();c.settings['waybeyond20-all-actions']=false;
 assert.equal(await c.wb20QuickTakeStandard('Dash'),false);assert.equal(c.sent.length,0);
 console.log('PASS all-actions resource composition: Grapple/Shove share Attack pool; cancel/failure/opt-out spend nothing; Dash reuses existing helper.');
})().catch(error=>{console.error(error);process.exitCode=1;});
