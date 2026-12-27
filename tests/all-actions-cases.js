const assert=require('node:assert/strict'),path=require('node:path');
module.exports=async(page,root)=>{
 await page.addScriptTag({path:path.join(root,'src/dndbeyond/content-scripts/combat-actions.js')});
 await page.evaluate(()=>{
  window.turn=1;window.wayBeyond20AttackActivationTurnKey=()=>String(turn);
  window.slotCounts={1:3,2:1,3:0};
  window.wayBeyond20AvailableSpellSlots=()=>Object.entries(slotCounts).filter(([,n])=>n>0).map(([level,available])=>({level:Number(level),available}));
  window.wayBeyond20SpellSlotState=level=>Object.hasOwn(slotCounts,level)?{available:slotCounts[level]}:null;
  document.querySelector('.ct-spell-pane')?.remove();
  const host=document.querySelector('#spells');host.replaceChildren();
  for(const [name,source,level,action] of [
   ['Mend','Bard',1,'Cast'],['Mend','Bard',2,'1stCast'],['Mend','Bard',3,'1stCast'],
   ['Mend','Feat',1,'Use'],['Mend','Feat',1,'Cast'],['Spark','Wizard',0,'At Will'],['Hidden','Wizard',1,'Prepare'],['<img src=x>','Bard',1,'Cast']]){
   const row=document.createElement('div');row.className='ct-spells-spell';row.dataset.level=level;
   row.innerHTML='<span class="ct-spell-name"></span><span class="ct-spells-spell__meta"></span><div class="ct-spells-spell__activation">1 action</div><div class="ct-spells-spell__range">60 ft.</div><div class="ct-spells-spell__action"></div>';
   row.querySelector('.ct-spell-name').textContent=name;row.querySelector('.ct-spells-spell__meta').textContent=source;
   if(action==='At Will')row.querySelector('.ct-spells-spell__action').textContent=action;
   else {const b=document.createElement('button');b.textContent=action;row.querySelector('.ct-spells-spell__action').append(b);}
   host.append(row);
  }
  window.casts=[];window.requests=[];window.slotPayments=0;
  window.wayBeyond20RunNativeSpellCast=async(row,action,options)=>{
   if(options?.unpaid) {await execute('ct-spell-pane',{nativeCast:options.unpaid});return true;}
   const identity=wayBeyond20NativeSpellIdentity(row);casts.push({...identity,label:undefined,action:action || 'cantrip'});
   if(/cast$/.test(action)){slotCounts[identity.level]--;slotPayments++;}
  };
  window.execute=async()=>{casts.push({name:'Spark',level:0,action:'cantrip'});};
  document.querySelector('.ct-spell-name').onclick=()=>{};
  window.oldMatches=wayBeyond20NativeSpellPaneMatches;
  window.wayBeyond20NativeSpellPaneMatches=()=>true;
  window.saved['waybeyond20-all-actions']=true;
  wb20QuickSession().descriptionAttempts=new Set();
  wb20QuickSession().descriptionAttempts.add('prevent-fixture-autoload');
  // No presentation lookups are needed for this cast-path fixture.
  window.wb20QuickScheduleDescriptions=()=>{};
  wb20QuickObserveSpells();wayBeyond20RefreshCombinedActions();
 });
 const groups=await page.evaluate(()=>wb20QuickGroups().map(g=>({key:g.key,name:g.name,source:g.spells[0].source,count:g.spells.length})));
 assert.equal(groups.length,4,'one per spell/source, not one per slot or category; Prepare excluded');
 assert.equal(groups.find(g=>g.name==='Mend'&&g.source==='Bard').count,3);
 assert.equal(groups.find(g=>g.source==='Feat').count,2,'slot and free-use variants of one source share one row');
 assert.equal(await page.locator('.wb20-quick-row select').count(),0,'individual names are not category dropdowns');
 assert.equal(await page.locator('#actions img[src=x]').count(),0,'names are rendered as text');
 for(const name of ['Dash','Disengage','Grapple','Shove'])assert.equal(await page.getByRole('button',{name:'Use '+name,exact:true}).count(),1);
 const key=groups.find(g=>g.name==='Mend'&&g.source==='Bard').key;
 const begin=async(k=key)=>{await page.evaluate(k=>{window.castPromise=wb20QuickCastIndividual(k);},k);await page.getByRole('heading',{name:/^Cast /}).waitFor();};
 const settle=async()=>{await page.waitForFunction(()=>!wb20QuickSession().pending);await page.waitForFunction(()=>wayBeyond20ActiveCharacterSheetTab().textContent==='Actions');};
 await begin();assert.match(await page.locator('.wb20-slot-summary').innerText(),/Level 1: 3 slots remaining.*Level 2: 1 slot remaining.*Level 3: 0 slots remaining/);
 await page.getByRole('button',{name:'Cancel',exact:true}).click();await settle();
 assert.equal(await page.evaluate(()=>slotPayments),0,'cancel spends nothing');
 assert.equal(await page.evaluate(()=>wayBeyond20ActiveCharacterSheetTab().textContent),'Actions','original tab restored');
 await begin();await page.locator('[name=casting-option]').selectOption('1');
 await page.evaluate(k=>wb20QuickCastIndividual(k),key); // double activation must resolve immediately without another chooser
 assert.equal(await page.locator('.wb20-individual-cast').count(),1);
 await page.locator('#prompt').getByRole('button',{name:'Cast',exact:true}).click();await settle();
 assert.deepEqual(await page.evaluate(()=>[casts[0].name,casts[0].level,slotCounts[1],slotCounts[2],slotPayments]),['Mend',2,3,0,1],'chosen native level, one payment, lower pool untouched');
 await begin();assert.match(await page.locator('.wb20-slot-summary').innerText(),/Level 2: 0 slots remaining/,'slot counts refresh at each cast');
 await page.evaluate(()=>turn++);await page.locator('#prompt').getByRole('button',{name:'Cast',exact:true}).click();await settle();
 assert.equal(await page.evaluate(()=>casts.length),1,'turn change during chooser sends nothing');
 await begin();await page.evaluate(()=>{saved['waybeyond20-all-actions']=false;});
 await page.locator('#prompt').getByRole('button',{name:'Cast',exact:true}).click();await settle();
 assert.equal(await page.evaluate(()=>casts.length),1,'mode disabled during chooser sends nothing');
 await page.evaluate(()=>{saved['waybeyond20-all-actions']=true;});
 await begin();await page.evaluate(()=>{document.querySelector('.ct-spells-spell[data-level="1"] button').disabled=true;});
 await page.locator('#prompt').getByRole('button',{name:'Cast',exact:true}).click();
 await page.getByRole('heading',{name:/: check resources$/}).waitFor();await page.getByRole('button',{name:'Cancel',exact:true}).click();await settle();
 assert.equal(await page.evaluate(()=>casts.length),1,'revalidates disabled controls after chooser and asks before sending');
 await page.evaluate(()=>document.querySelector('.ct-spells-spell[data-level="1"] button').disabled=false);
 await require('./all-actions-slot-warning')(page,{begin,settle,bard:key,feat:groups.find(g=>g.source==='Feat').key});
 await begin(groups.find(g=>g.source==='Feat').key);await page.locator('[name=casting-option]').selectOption('1');await page.locator('#prompt').getByRole('button',{name:'Cast',exact:true}).click();await settle();
 assert.deepEqual(await page.evaluate(()=>[casts.at(-1).action,slotPayments]),['use',1],'native free-use route preserved without a slot payment');
 await begin(groups.find(g=>g.name==='Spark').key);await page.locator('#prompt').getByRole('button',{name:'Cast',exact:true}).click();await settle();
 assert.deepEqual(await page.evaluate(()=>[casts.at(-1).action,slotPayments]),['cantrip',1],'at-will cantrip uses existing executor, no slots');
 await page.evaluate(()=>{
  window.oldOwner=character;window.character={getSetting:(k,d)=>d,mergeCharacterSettings:()=>{}};
 });
 assert.equal(await page.evaluate(()=>wb20QuickAllActionsEnabled()),false,'preference belongs to the character');
 await page.evaluate(()=>{character=oldOwner;saved['waybeyond20-all-actions']=false;wayBeyond20RefreshCombinedActions();});
 assert.equal(await page.getByRole('button',{name:'Use Dash',exact:true}).count(),0,'disabling removes standard rows');
 assert.ok(await page.locator('.wb20-quick-row select').count()>0,'category view returns');
 const openManage = () => page.evaluate(()=>{wb20QuickManage(document.querySelector('#actions'));});
 const modeToggle = page.getByRole('checkbox',{name:'All Spells and Actions',exact:true});
 await openManage();
 assert.equal(await modeToggle.isChecked(),false);
 await modeToggle.check();
 await page.locator('#prompt').getByRole('button',{name:'Cancel',exact:true}).click();
 assert.equal(await page.evaluate(()=>saved['waybeyond20-all-actions']),false);
 await openManage();
 await modeToggle.check();
 await page.locator('#prompt').getByRole('button',{name:'Save',exact:true}).click();
 await page.getByRole('button',{name:'Use Dash',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>saved['waybeyond20-all-actions']),true);
 await openManage();
 assert.equal(await modeToggle.isChecked(),true);
 await modeToggle.uncheck();
 await page.locator('#prompt').getByRole('button',{name:'Save',exact:true}).click();
 assert.equal(await page.evaluate(()=>saved['waybeyond20-all-actions']),false);
 assert.equal(await page.getByRole('button',{name:'Use Dash',exact:true}).count(),0);
 assert.deepEqual(await page.evaluate(()=>({casts:casts.length,payments:slotPayments})),{casts:3,payments:1},'render/toggle never activates');
 await page.evaluate(()=>{
  saved['waybeyond20-all-actions']=true;
  window.sendRollWithCharacter=async(type,formula,args)=>{requests.push(args);return true;};
 });
 await page.evaluate(()=>{window.maneuver=wb20QuickTakeStandard('Grapple');});
 await page.getByRole('button',{name:'Record attack',exact:true}).click();await settle();
 assert.deepEqual(await page.evaluate(()=>[requests.at(-1).name,requests.at(-1)['waybeyond20-turn-resource'].actionType]),['Grapple','Attack'],'grapple uses one shared Attack request, never a separate full-action payment');
 assert.equal(await page.evaluate(()=>requests.at(-1).rollDamage),undefined,'maneuver never rolls weapon damage');
 console.log('PASS all-actions: per-character opt-in, one row per spell/source, slot levels/counts, cancel/double/stale/disabled/free/cantrip guards, standard actions, legacy restore, escaped names. Native delivery modeled.');
};
