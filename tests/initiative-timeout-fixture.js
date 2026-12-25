const assert=require('node:assert/strict');
module.exports=async page=>{
 await page.evaluate(()=>{
  window.originalInitiative=initiative;
  initiative=async()=>{const roll=new DNDBRoll('1d20+4.16');roll.setRollType('initiative');await new DNDBRoller().resolveRolls('Initiative (+4.16)',[roll],{type:'initiative',initiative:'+4.16',whisper:WhisperType.YES});return roll.total;};
  window.originalDiceHandler=manager._handleDiceBrokerMessage;
  manager._handleDiceBrokerMessage=function(message){if(message.eventType!=='dice/roll/fulfilled')return originalDiceHandler.call(this,message);};
  window.originalTimeout=manager._startPendingTimeout;
  manager._startPendingTimeout=function(pending){return originalTimeout.call(this,pending,2300);};
 });
 for(const late of [false,true]){
  const baseline=await page.evaluate(late=>{withholdNativeResult=late;nativeFace=19;window.timeoutBefore=records.filter(e=>e.eventType==='dice/roll/fulfilled').length;window.sequenceBefore=sequence;window.timeoutOperation=initiative();return timeoutBefore;},late);
  await page.waitForFunction(()=>sequence>sequenceBefore);
  const id=await page.evaluate(()=>'native-'+sequence);
  if(!late){
   await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,2100)));
   assert.equal(await page.evaluate(()=>records.filter(e=>e.eventType==='dice/roll/fulfilled').length),baseline,'a slow Initiative must not publish the bare native die at the old two-second deadline');
  }
  const accepted=await page.evaluate(()=>timeoutOperation);
  if(late){
   assert.equal(await page.evaluate(()=>records.filter(e=>e.eventType==='dice/roll/fulfilled').length),baseline,'wait for the matching native context, rather than synthesize a public message');
   await page.evaluate(id=>native.dispatch(nativeMessage('dice/roll/fulfilled',id,19,'userId')),id);
  }
  const entries=await page.evaluate(id=>records.filter(e=>e.eventType==='dice/roll/fulfilled'&&e.data.rollId===id),id);
  assert.equal(entries.length,1,'one result, not raw plus correction');
  assert.equal(entries[0].data.action,'Initiative');
  assert.equal(entries[0].data.rolls[0].result.total,accepted,'Game Log equals the accepted local fallback, including the full bonus and decimal tiebreaker');
  assert.equal(entries[0].data.rolls[0].diceNotation.constant,4.16);
  assert.equal(entries[0].messageScope,'userId','the original private audience is retained');
 }
 await page.evaluate(()=>{manager._handleDiceBrokerMessage=originalDiceHandler;manager._startPendingTimeout=originalTimeout;initiative=originalInitiative;withholdNativeResult=false;});
 const expiry=await page.evaluate(()=>{
  const original=window.setTimeout;window.setTimeout=(fn,ms,...args)=>ms===60000?(window.expireInitiative=fn,0):original(fn,ms,...args);
  const before=records.filter(event=>event.eventType==='dice/roll/fulfilled').length;
  sendCustomEvent('MBPendingRoll',[{name:'Initiative',gameLog:{id:'expire-test',initiative:true},rolls:[{type:'initiative'}]}]);
  native.dispatch(nativeMessage('dice/roll/pending','expire-native',null,'userId'));
  native.dispatch(nativeMessage('dice/roll/fulfilled','expire-native',19,'userId'));
  expireInitiative();window.setTimeout=original;
  return {before,after:records.filter(event=>event.eventType==='dice/roll/fulfilled').length,remaining:window.__beyond20_mb2_override_queue__.some(entry=>entry.gameLog?.id==='expire-test')};
 });
 assert.equal(expiry.after,expiry.before,'expiry never releases an incorrect raw Initiative');assert.equal(expiry.remaining,false,'the pending entry is bounded');
 console.log('PASS Initiative timeout: early/late native results keep one accepted full-bonus fallback and private audience, never a raw-die-only log entry.');
};
