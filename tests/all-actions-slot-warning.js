const assert=require('node:assert/strict');
// Empty, unknown and natively disabled resources: Proceed/Cancel, never silent and never blocked.
// Called from all-actions-cases.js with its fixture. Native delivery is modeled.
module.exports=async(page,{begin,settle,bard,feat})=>{
 await page.evaluate(()=>{
  window.savedWarningState={slotCounts:{...slotCounts},slotPayments,casts:[...casts],execute};
  window.sent=[];
  window.execute=async(pane,options)=>{sent.push({pane,paid:!options});options?.nativeCast?.();};
 });
 const reset=async(change='')=>page.evaluate(change=>{
  casts.length=0;sent.length=0;warnings.length=0;slotPayments=0;slotCounts={1:3,2:1,3:0};
  document.querySelectorAll('.ct-spells-spell button').forEach(b=>{b.disabled=false;b.removeAttribute('aria-disabled');});
  if(change==='unknown')delete slotCounts[3];
  if(change==='disabled')document.querySelector('.ct-spells-spell[data-level="1"] button').disabled=true;
  if(change==='aria')document.querySelector('.ct-spells-spell[data-level="1"] button').setAttribute('aria-disabled','true');
  if(change==='free')Array.from(document.querySelectorAll('.ct-spells-spell button')).find(b=>b.textContent==='Use').disabled=true;
 },change);
 const state=()=>page.evaluate(()=>({casts:casts.length,sent:sent.length,payments:slotPayments,slots:{...slotCounts},warnings:[...warnings]}));
 const heading=page.getByRole('heading',{name:/: check resources$/});
 const choose=async(key,option)=>{await begin(key);await page.locator('[name=casting-option]').selectOption(option);
  await page.locator('#prompt').getByRole('button',{name:'Cast',exact:true}).click();};
 const answer=name=>page.locator('#prompt').getByRole('button',{name,exact:true}).click();
 for(const [change,key,option,reason] of [
  ['',bard,'2',/No level 3 spell slots remain/],['unknown',bard,'2',/level 3 spell slots could not be read/],
  ['disabled',bard,'0',/shows this casting option as unavailable/],['aria',bard,'0',/shows this casting option as unavailable/],
  ['free',feat,'1',/shows this casting option as unavailable/]]){
  await reset(change);const before=(await state()).slots;
  await choose(key,option);await heading.waitFor();
  assert.match(await page.locator('.wb20-individual-cast-warning').innerText(),reason);
  await answer('Cancel');await settle();
  assert.deepEqual(await state(),{casts:0,sent:0,payments:0,slots:before,warnings:[]},'cancel changes nothing: '+reason);
  await choose(key,option);await heading.waitFor();await answer('Proceed');await settle();
  const after=await state();
  assert.deepEqual([after.casts,after.sent,after.payments,after.slots],[0,1,0,before],'proceed sends once, with no automatic payment: '+reason);
  assert.equal(after.warnings.length,1);assert.match(after.warnings[0],/No slot or use was deducted; check your resources manually/);
 }
 await reset();await choose(bard,'2');await heading.waitFor();await page.evaluate(()=>turn++);await answer('Proceed');await settle();
 assert.equal((await state()).sent,0,'turn change during the warning sends nothing');
 await reset();await choose(bard,'2');await heading.waitFor();
 await page.evaluate(()=>{window.gone=document.querySelector('.ct-spells-spell[data-level="3"]');window.goneNext=gone.nextSibling;gone.remove();});
 await answer('Proceed');await settle();
 assert.equal((await state()).sent,0,'a row that disappears during the warning is not replaced by a neighbor');
 await page.evaluate(()=>goneNext.before(gone));
 await reset();await choose(bard,'0');await settle();
 const paid=await state();assert.deepEqual([paid.casts,paid.sent,paid.payments,paid.slots[1]],[1,0,1,2],'an available slot casts and pays as before, without a warning');
 // Magic Missile chooses its level, warns and pays in its own dialog: never ask twice.
 await reset();
 const missile=await page.evaluate(()=>{
  window.wb20MissilePrepare=()=>{};
  const row=document.querySelector('.ct-spells-spell[data-level="3"]').cloneNode(true);row.id='missile-row';
  row.querySelector('.ct-spell-name').textContent='Magic Missile';document.querySelector('#spells').append(row);
  wb20QuickObserveSpells();return wb20QuickGroups().find(g=>g.name==='Magic Missile').key;
 });
 for(const disabled of [false,true]){
  await page.evaluate(d=>{casts.length=0;document.querySelector('#missile-row button').disabled=d;},disabled);
  await choose(missile,'0');await settle();
  assert.deepEqual(await page.evaluate(()=>[casts.map(c=>[c.name,c.level]),sent.length]),[[['Magic Missile',3]],0],'Magic Missile goes straight to its own payment dialog');
 }
 await page.evaluate(()=>{document.querySelector('#missile-row').remove();delete window.wb20MissilePrepare;wb20QuickObserveSpells();wayBeyond20RefreshCombinedActions();});
 await reset();await page.evaluate(()=>{const s=savedWarningState;slotCounts=s.slotCounts;slotPayments=s.slotPayments;casts.splice(0,casts.length,...s.casts);execute=s.execute;});
 console.log('PASS slot warning: empty, unknown, disabled, aria-disabled and exhausted free use; cancel, proceed, stale turn/row, paid route unchanged, Magic Missile asked once. Native delivery modeled.');
};
