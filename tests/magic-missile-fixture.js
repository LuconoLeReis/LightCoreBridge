const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
module.exports=async(page,root,src,fn)=>{
 await page.addScriptTag({content:fs.readFileSync(path.join(root,'src/dndbeyond/content-scripts/magic-missile.js'),'utf8')});
 await page.addScriptTag({content:`
 var missilePackets=[],missileTurn=1;
 function wayBeyond20EscapeFollowupText(v){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
 wayBeyond20AttackActivationTurnKey=()=>missileTurn;
 dndbeyondDiceRoller._prompter={prompt:async(title,html,ok,cancel)=>{var host=document.createElement('div');host.id='missile-dialog';host.innerHTML=html;document.body.append(host);return new Promise(resolve=>{window.resolveMissiles=(accept)=>{const f=$(host.querySelector('form'));host.remove();resolve(accept?f:null);};if(host.querySelector('.wb20-missile-resource-warning'))for(const [label,accept] of [[ok,true],[cancel,false]]){const button=document.createElement('button');button.textContent=label;button.onclick=()=>resolveMissiles(accept);host.append(button);}});}};
 var originalSend=sendRoll;sendRoll=async(...args)=>{const accepted=await originalSend(...args);if(accepted)missilePackets.push(JSON.parse(JSON.stringify(args[3])));return accepted;};
 function resetMissiles(){resetSlots();missilePackets=[];packets=[];events=[];warnings=[];failCast=false;throwCast=false;managed=false;intervention=false;secondary=false;autoDamage=false;key_modifiers={};character=owner;
 document.querySelector('.ct-spell-name').textContent='Magic Missile';document.querySelector('.ct-sidebar__header-parent').textContent='Wizard';document.querySelector('.ct-spell-caster__casting-level-current').textContent='1st Level';
 document.querySelector('.ct-spell-caster__casting-action button').textContent='Cast';document.querySelector('.ct-spell-pane').insertAdjacentHTML('beforeend','<div class="ct-spell-caster__modifiers--damages"><div class="ct-spell-caster__modifier--damage"><span class="ct-spell-caster__modifier-amount">1d4+1</span><span class="ct-damage-type-icon"><span class="ct-tooltip" data-original-title="Force"></span></span></div></div>');
 propertyListToDict=()=>({'To Hit':'--','Range/Area':'120 ft.','Duration':'Instantaneous','Casting Time':'1 Action','Components':'V/S'});}
 function cleanupMissiles(){document.querySelectorAll('.ct-spell-caster__modifiers--damages').forEach(n=>n.remove());resetMissiles();}
 `});
 const start=async()=>{await page.evaluate(()=>{cleanupMissiles();window.missileCast=execute('ct-spell-pane');});await page.locator('.wb20-missile-form').waitFor();};
 const finish=async(accept=true)=>{await page.evaluate(v=>resolveMissiles(v),accept);return page.evaluate(()=>Promise.race([missileCast,new Promise((_,reject)=>setTimeout(()=>reject(Error('Cast did not finish: '+JSON.stringify({warnings,dialogs:document.querySelectorAll('.wb20-missile-form').length}))),4000))]));};
 let cases=0;
 await start();assert.match(await page.locator('.wb20-missile-count').innerText(),/^3 missiles/);await finish();
 assert.deepEqual(await page.evaluate(()=>[missilePackets[0].damages,missilePackets[0].rollAttack,missilePackets[0].rollDamage,wayBeyond20SpellSlotState(1).available]),[['3d4+3'],false,true,3]);cases++;
 await start();await page.locator('[name="slot"]').selectOption('3');await page.locator('[name="targets"]').selectOption('2');
 await page.locator('[name="target-0"]').fill('Ogre');await page.locator('[name="target-1"]').fill('Goblin');
 await page.locator('[name="missiles-0"]').fill('4');await page.locator('[name="missiles-1"]').fill('1');
 assert.equal(await page.locator('.wb20-missile-remaining').innerText(),'All missiles assigned.');await finish();
 assert.deepEqual(await page.evaluate(()=>[missilePackets[0].damages,wayBeyond20SpellSlotState(1).available,wayBeyond20SpellSlotState(3).available]),[['4d4+4','1d4+1'],4,3]);
 assert.match(await page.evaluate(()=>missilePackets[0]['damage-types'][0]),/Ogre \(4 missiles\)/);cases++;
 for(const cancelKind of ['cancel','turn','owner','pane','failed']){
  await start();await page.evaluate(kind=>{if(kind==='turn')missileTurn++;if(kind==='owner')character={...owner};if(kind==='pane')document.querySelector('.ct-spell-name').textContent='Shield';if(kind==='failed')failCast=true;},cancelKind);
  await finish(cancelKind!=='cancel');assert.equal(await page.evaluate(()=>missilePackets.length),0,cancelKind);assert.equal(await page.evaluate(()=>wayBeyond20SpellSlotState(1).available),4,cancelKind);cases++;
 }
 await start();await page.locator('[name="slot"]').selectOption('3');await page.locator('[name="targets"]').selectOption('2');await page.locator('[name="missiles-0"]').fill('5');
 await page.evaluate(()=>resolveMissiles(true));await page.locator('.wb20-missile-form').waitFor();assert.equal(await page.evaluate(()=>missilePackets.length),0);await finish(false);cases++;
 for(const proceed of [false,true]){
  await page.evaluate(proceed=>{cleanupMissiles();for(const box of document.querySelectorAll('[data-level="1"]'))box.setAttribute('aria-checked','true');window.missileCast=execute('ct-spell-pane');},proceed);
  await page.locator('.wb20-missile-form').waitFor();await page.evaluate(()=>resolveMissiles(true));
  await page.locator('#missile-dialog').getByRole('button',{name:proceed?'Cast anyway':'Cancel',exact:true}).click();
  await page.evaluate(()=>missileCast);assert.equal(await page.evaluate(()=>missilePackets.length),proceed?1:0);assert.equal(await page.evaluate(()=>wayBeyond20SpellSlotState(1).available),0);cases++;
 }
 await start();await page.evaluate(()=>{window.duplicateMissiles=execute('ct-spell-pane');});assert.equal(await page.evaluate(()=>duplicateMissiles),false);await finish(false);cases++;
 await page.evaluate(()=>{cleanupMissiles();window.displayMissiles=rollSpell(true);});await page.evaluate(()=>displayMissiles);assert.equal(await page.locator('.wb20-missile-form').count(),0);assert.equal(await page.evaluate(()=>wayBeyond20SpellSlotState(1).available),4);cases++;
 await start();await page.locator('[name="slot"]').selectOption('9');await page.locator('[name="targets"]').selectOption('11');assert.equal(await page.locator('.wb20-missile-target').count(),11);await page.locator('[data-missile-preset="one"]').click();assert.equal(await page.locator('[name="missiles-0"]').inputValue(),'11');await finish(false);cases++;
 await page.evaluate(()=>{cleanupMissiles();window.freeMissiles=0;document.querySelector('.ct-spell-caster__casting-action button').textContent='Use';window.missileCast=execute('ct-spell-pane',{nativeCast:()=>freeMissiles++});});
 await page.locator('.wb20-missile-form').waitFor();assert.equal(await page.locator('[name="slot"]').inputValue(),'free');await finish();assert.deepEqual(await page.evaluate(()=>[freeMissiles,wayBeyond20SpellSlotState(1).available,missilePackets.length]),[1,4,1]);cases++;
 await page.evaluate(()=>{cleanupMissiles();document.querySelector('.ct-spell-caster__modifier-amount').textContent='2d4+2';window.missileCast=execute('ct-spell-pane');});await page.locator('.wb20-missile-form').waitFor();await finish();assert.equal(await page.evaluate(()=>missilePackets.length),0);assert.equal(await page.evaluate(()=>wayBeyond20SpellSlotState(1).available),4);cases++;
 // Native sidebar Cast is intercepted BEFORE DDB can pay or other roll handlers run.
 await page.addScriptTag({content:'var wayBeyond20NativeCastPending=false,wayBeyond20NativeCastReplays=new WeakSet();'+fn(src,'wayBeyond20InstallNativeSpellCasting')});
 await page.evaluate(()=>{cleanupMissiles();var realExecute=execute;execute=(...args)=>window.missileCast=realExecute(...args);window.nativeButtonClicks=0;document.querySelector('.ct-spell-caster__casting-action button').onclick=()=>{nativeButtonClicks++;document.querySelector('[data-level="1"]').click();};wayBeyond20InstallNativeSpellCasting();});
 await page.locator('.ct-spell-caster__casting-action button').click();await page.locator('.wb20-missile-form').waitFor();await finish(false);assert.deepEqual(await page.evaluate(()=>[nativeButtonClicks,wayBeyond20SpellSlotState(1).available,missilePackets.length]),[0,4,0]);cases++;
 for(const name of ['wayBeyond20SpellRowLevel','wayBeyond20NativeSpellIdentity','wayBeyond20NativeSpellPaneMatches','wayBeyond20CommitNativeSpellCast','wayBeyond20RunNativeSpellCast'])await page.addScriptTag({content:fn(src,name)});
 await page.evaluate(()=>{cleanupMissiles();var nativeHeader=document.createElement('div');nativeHeader.className='ct-sidebar__header';nativeHeader.append(document.querySelector('.ct-sidebar__header-parent'),document.querySelector('.ct-sidebar__heading'));document.querySelector('.ct-spell-pane').prepend(nativeHeader);window.resetHijackQuickRollState=()=>{};const directCast=wb20CastMissilesFromList;wb20CastMissilesFromList=(...args)=>window.missileCast=directCast(...args);var row=document.createElement('div');row.className='ct-spells-spell';row.dataset.level='3';row.innerHTML='<span class="ct-spell-name">Magic Missile</span><span class="ct-spells-spell__meta">Wizard</span><div class="ct-spells-spell__action"><button id="native-missile-upcast">1stCast</button></div>';row.querySelector('.ct-spell-name').onclick=()=>document.querySelector('.ct-spell-caster__casting-level-current').textContent='3rd Level';row.querySelector('button').onclick=()=>{nativeButtonClicks++;document.querySelector('[data-level="3"]').click();};document.body.append(row);});
 await page.locator('#native-missile-upcast').click();await page.locator('.wb20-missile-form').waitFor();assert.match(await page.locator('.wb20-missile-count').innerText(),/^5 missiles/);await finish();assert.deepEqual(await page.evaluate(()=>[nativeButtonClicks,wayBeyond20SpellSlotState(1).available,wayBeyond20SpellSlotState(3).available,missilePackets[0].damages]),[0,4,3,['5d4+5']]);cases++;
 // DDB can open a base-level spell body beside its sidebar header even when
 // the Spells list action requested an upcast. Keep its selected slot.
 await page.evaluate(()=>{
  cleanupMissiles();
  const pane=document.querySelector('.ct-spell-pane'), header=pane.querySelector('.ct-sidebar__header');
  const sidebar=document.createElement('aside');sidebar.setAttribute('aria-label','Information Sidebar');
  pane.before(sidebar);sidebar.append(header,pane);
  header.querySelector('.ct-sidebar__header-parent').textContent='Bard • Magical Secrets';
  const button=document.querySelector('#native-missile-upcast'), row=button.closest('.ct-spells-spell');
  row.querySelector('.ct-spells-spell__meta').innerHTML='<span>Bard</span><span>Magical Secrets</span>';
  window.spellDetailsOpened=0;
  row.querySelector('.ct-spell-name').onclick=()=>spellDetailsOpened++;
 });
 await page.locator('#native-missile-upcast').click();
 await page.locator('.wb20-missile-form').waitFor({timeout:2500});
 assert.equal(await page.locator('[name="slot"]').inputValue(),'3');
 assert.match(await page.locator('.wb20-missile-count').innerText(),/^5 missiles/);
 await finish();
 assert.deepEqual(await page.evaluate(()=>[nativeButtonClicks,wayBeyond20SpellSlotState(1).available,wayBeyond20SpellSlotState(3).available,missilePackets[0].damages]),[0,4,3,['5d4+5']]);cases++;
 assert.equal(await page.evaluate(()=>spellDetailsOpened),0);
 await page.evaluate(()=>{
  const pane=document.querySelector('.ct-spell-pane'), sidebar=pane.parentElement;
  pane.prepend(sidebar.querySelector('.ct-sidebar__header'));sidebar.before(pane);sidebar.remove();
  document.querySelector('#native-missile-upcast').closest('.ct-spells-spell').remove();
 });
 // The real combined Actions entry uses its current-session spell list without
 // switching tabs, opening a sidebar, or requiring a preliminary Cast dialog.
 await page.addScriptTag({path:path.join(root,'src/dndbeyond/content-scripts/quick-list.js')});
 await page.evaluate(()=>{
  cleanupMissiles();
  const get=owner.getSetting;
  owner.getSetting=(key,fallback)=>key==='waybeyond20-all-actions'?true:get(key,fallback);
  window.wayBeyond20RefreshCombinedActions=()=>{};
  window.wb20QuickVisitSpells=()=>{throw Error('Magic Missile must stay on Actions');};
  wb20QuickSession().spells=[{name:'Magic Missile',source:'BardMagical Secrets',level:1,action:'Cast',time:'1 Action',cost:'action',range:'120 ft.'}];
  document.querySelector('.ct-sidebar__heading').remove();
  document.querySelector('.ct-spell-pane').classList.remove('ct-spell-pane');
  window.missileCast=wb20QuickCastIndividual(wb20QuickIndividualSpells()[0].key);
 });
 await page.locator('.wb20-missile-form').waitFor({timeout:2500});
 await page.locator('[name="slot"]').selectOption('3');
 await finish();
 assert.deepEqual(await page.evaluate(()=>[wayBeyond20SpellSlotState(1).available,wayBeyond20SpellSlotState(3).available,missilePackets[0].damages]),[4,3,['5d4+5']]);cases++;
 await page.evaluate(()=>{
  window.detachedSlots=document.querySelector('#slots');
  detachedSlots.remove();warnings=[];missilePackets=[];
  window.missileCast=wb20QuickCastIndividual(wb20QuickIndividualSpells()[0].key);
 });
 await page.locator('.wb20-missile-form').waitFor({timeout:2500});
 await page.evaluate(()=>resolveMissiles(true));
 const warning=page.locator('.wb20-missile-resource-warning');
 await warning.waitFor();assert.match(await warning.innerText(),/mark one level 1 slot/);
 assert.equal(await page.locator('#missile-dialog select').count(),0);
 await page.getByRole('button',{name:'Cast and mark manually',exact:true}).click();
 await page.evaluate(()=>missileCast);
 assert.deepEqual(await page.evaluate(()=>missilePackets[0].damages),['3d4+3']);
 assert.ok(await page.evaluate(()=>warnings.some(w=>/No automatic slot payment was made/.test(w))));cases++;
 // Keep Actions selected and supply only the data the native Actions component
 // receives. The production content script and page broker exchange real events.
 const broker=fs.readFileSync(path.join(root,'src/dndbeyond/page-scripts/message-broker.js'),'utf8');
 const begin=broker.indexOf('    function b20ActionSpellSlotContext(');
 const end=broker.indexOf('    function b20PaladinSmiteUseEntry(',begin);
 assert.ok(begin>=0 && end>begin);
 const utils=fs.readFileSync(path.join(root,'src/common/utils.js'),'utf8');
 await page.addScriptTag({content:
  'function getBrowser(){return "Chrome";}\n'+fn(utils,'sendCustomEvent')+fn(utils,'addCustomEventListener')+
  broker.slice(begin,end)+'addCustomEventListener("WayBeyond20ActionSpellSlots", actionSpellSlots);'});
 await page.evaluate(()=>{
  const root=document.body.appendChild(document.createElement('div'));
  root.id='character-tools-target';
  owner._id='123';window.writes=[];window.slotRecords=[{level:1,used:1},{level:3,used:2}];
  window.appEnv={characterId:123,isReadonly:false};
  const actionsProps={isReadonly:false,ritualSpells:[],spellCasterInfo:{spellSlots:[]}};
  window.refreshFixtureSlots=()=>{
   actionsProps.spellCasterInfo.spellSlots=slotRecords.map(record=>({...record,available:record.level===1?4:2}));
  };
  refreshFixtureSlots();
  const store={
   getState:()=>({appEnv,character:{id:123,spellSlots:slotRecords}}),
   dispatch:action=>{
    writes.push(action);
    setTimeout(()=>{
     for(const record of slotRecords){
      const used=action.payload['level'+record.level];
      if(used!==undefined)record.used=used;
     }
     refreshFixtureSlots();
    },20);
   }
  };
  const fiber={child:{memoizedProps:{store},child:{memoizedProps:actionsProps}}};
  root['__reactContainer$fixture']={stateNode:{current:fiber}};
 });
 assert.deepEqual(await page.evaluate(()=>wb20MissileActionSlots(character)),[{level:1,available:3},{level:3,available:0}]);
 for(const outcome of ['cancel','failed','accepted']){
  await page.evaluate(outcome=>{
   for(const record of slotRecords)record.used=0;
   refreshFixtureSlots();missilePackets=[];warnings=[];failCast=outcome==='failed';
   window.missileCast=wb20QuickCastIndividual(wb20QuickIndividualSpells()[0].key);
  },outcome);
  await page.locator('.wb20-missile-form').waitFor();
  assert.match(await page.locator('[name="slot"] option[value="3"]').innerText(),/2 slots left/);
  await page.locator('[name="slot"]').selectOption('3');
  await finish(outcome!=='cancel');
  const accepted=outcome==='accepted';
  assert.deepEqual(await page.evaluate(()=>({
   damage:missilePackets.map(packet=>packet.damages),slotRecords,writes,warnings
  })),{
   damage:accepted?[['5d4+5']]:[],
   slotRecords:[{level:1,used:0},{level:3,used:accepted?1:0}],
   writes:accepted?[{type:'character.SPELL_LEVEL_SPELL_SLOTS_SET',payload:{level3:1},
    meta:{commit:{type:'character.SPELL_LEVEL_SPELL_SLOTS_SET_COMMIT'}}}]:[],
   warnings:[]
  });cases++;
 }
 assert.equal(await page.evaluate(()=>wb20MissileActionSlots(character,3,2)),false,'stale availability is not written');
 await page.evaluate(()=>{appEnv.isReadonly=true;});
 assert.equal(await page.evaluate(()=>wb20MissileActionSlots(character,3,1)),null,'read-only sheet is not written');
 assert.equal(await page.evaluate(()=>writes.length),1);cases++;
 await page.evaluate(()=>{owner._id='fixture-owner';document.getElementById('character-tools-target').remove();});
 // Recreate the existing pane fixture for tests of sidebar-specific features.
 await page.evaluate(()=>{
  document.body.append(detachedSlots);
  const body=document.querySelector('.ct-spell-caster__casting-level-current').parentElement;
  body.classList.add('ct-spell-pane');
  body.querySelector('.ct-sidebar__header').insertAdjacentHTML('beforeend','<div class="ct-sidebar__heading"><span class="ct-spell-name">Magic Missile</span></div>');
  window.wb20QuickVisitSpells=async fn=>fn();
 });
 // Native modern display-name customization: no original-name alias in Notes.
 await page.evaluate(()=>{cleanupMissiles();var label=document.querySelector('.ct-sidebar__heading .ct-spell-name');label.className='styles_spellName__fixture';label.innerHTML='Starlight Signals<span data-tooltip-content="Spell is Customized">*</span>';document.querySelector('.ct-spell-detail__description').textContent='You create three glowing darts of magical force. Each dart strikes a creature of your choice that you can see within range. A dart deals 1d4 + 1 Force damage to its target. The darts all strike simultaneously, and you can direct them to hit one creature or several. The spell creates one more dart for each spell slot level above 1.';window.missileCast=execute('ct-spell-pane');});
 await page.locator('.wb20-missile-form').waitFor();await finish();assert.deepEqual(await page.evaluate(()=>[missilePackets[0].name,missilePackets[0].damages,wayBeyond20SpellSlotState(1).available]),['Starlight Signals',['3d4+3'],3]);cases++;
 await page.evaluate(()=>{var label=document.querySelector('.ct-sidebar__heading [class*="styles_spellName"]');label.className='ct-spell-name';label.textContent='Magic Missile';cleanupMissiles();window.wandCharges=7;var originalSource=document.querySelector('.ct-sidebar__header-parent');originalSource.className='native-source';originalSource.textContent='Test item';document.querySelector('.ct-spell-caster__casting-action button').innerHTML='1 Charge<span class="ct-spell-caster__casting-action-count--limited-use">7</span>';for(const level of [1,3]){var row=document.createElement('div');row.className='ct-spells-spell';row.dataset.level=String(level);row.innerHTML='<span class="styles_spellName__fixture">Magic Missile</span><div class="ct-spells-spell__meta"><span>Legacy</span><span class="styles_itemName__fixture">Test item</span></div><div class="ct-spells-spell__action"><button id="item-missile-'+level+'">'+(level===1?'1 C':'1st3 C')+'</button></div>';row.querySelector('button').onclick=()=>{wandCharges-=level;document.querySelector('.ct-spell-caster__casting-action-count--limited-use').textContent=String(wandCharges);};document.body.append(row);}});

 await page.evaluate(()=>{
  const item='Test item';
  const spellsTab=document.createElement('button'), inventoryTab=document.createElement('button');
  spellsTab.textContent='Spells'; inventoryTab.textContent='Inventory';
  document.body.append(spellsTab,inventoryTab);
  let active=spellsTab;
  const surface=document.createElement('section'), vault=document.createElement('div');
  document.body.append(surface,vault);
  window.nativeChargeAttempts=0;
  window.nativeWandPipClicks=0;
  window.suppressWandUpdate=false;
  function renderInventory(){
    surface.innerHTML='<div class="ct-inventory-item"><span class="styles_itemNameContainer__fixture"><span class="styles_itemName__fixture">Test item</span><span>Wand</span></span><span class="charge-summary"></span></div>';
    surface.querySelector('.charge-summary').textContent=wandCharges+'/7 Charges';
    surface.querySelector('.ct-inventory-item').onclick=()=>{
      vault.innerHTML='<aside role="dialog" aria-label="Information Sidebar"><button aria-label="Show sidebar">Show sidebar</button></aside>';
      vault.querySelector('button').onclick=showWand;
    };
    function showWand(){
      vault.innerHTML='<aside role="dialog" aria-label="Information Sidebar"><h1 class="ct-sidebar__heading">Test item</h1><button aria-label="Hide sidebar"></button><div class="ct-item-detail-abilities__limited-uses"><div class="ct-item-detail-abilities__limited-uses-label">Charges</div><div class="ct-item-detail-abilities__limited-uses-manager"></div></div></aside>';
      vault.querySelector('button').onclick=()=>vault.replaceChildren();
      renderPips();
    }
  }
  function renderPips(){
    const group=vault.querySelector('.ct-item-detail-abilities__limited-uses-manager');
    group.replaceChildren();
    for(let i=0;i<7;i++){
      const pip=document.createElement('div');
      pip.setAttribute('role','checkbox');
      pip.setAttribute('aria-label','use');
      pip.setAttribute('aria-checked',String(i<7-wandCharges));
      pip.onclick=()=>{
        nativeWandPipClicks++;
        if(suppressWandUpdate)return;
        wandCharges--;
        const counter=document.querySelector('.ct-spell-caster__casting-action-count--limited-use');
        if(counter)counter.textContent=String(wandCharges);
        renderInventory();
        renderPips();
      };
      group.append(pip);
    }
  }
  spellsTab.onclick=()=>{active=spellsTab;surface.replaceChildren();vault.replaceChildren();};
  inventoryTab.onclick=()=>{active=inventoryTab;renderInventory();};
  wayBeyond20ActiveCharacterSheetTab=()=>active;
  wayBeyond20CharacterSheetTab=name=>name==='Inventory'?inventoryTab:spellsTab;
  window.wayBeyond20RestoreCharacterSheetTab=tab=>tab.click();
  for(const button of document.querySelectorAll('button[id^="item-missile-"]'))button.onclick=()=>nativeChargeAttempts++;
 });
 await page.locator('#item-missile-1').click();await page.locator('.wb20-missile-form').waitFor();assert.match(await page.locator('[name="slot"]').innerText(),/3 charges; 7 left/);await page.locator('[name="slot"]').selectOption('3');await page.locator('[name="targets"]').selectOption('2');await page.locator('[name="missiles-0"]').fill('4');await page.locator('[name="missiles-1"]').fill('1');await finish();
 assert.deepEqual(await page.evaluate(()=>[wandCharges,wayBeyond20SpellSlotState(1).available,wayBeyond20SpellSlotState(3).available,missilePackets[0].damages,nativeWandPipClicks,nativeChargeAttempts,wayBeyond20ActiveCharacterSheetTab().textContent]),[4,4,4,['4d4+4','1d4+1'],3,0,'Spells']);cases++;
 await page.evaluate(()=>{
  packets=[];missilePackets=[];window.missileCast=null;
  document.querySelector('.ct-spell-pane').classList.remove('ct-spell-pane');
  document.querySelector('.ct-spell-caster__casting-action-count--limited-use').remove();
  document.querySelector('#item-missile-1').closest('.ct-spells-spell')
    .insertAdjacentHTML('beforeend','<div class="ct-spells-spell__notes">1 Charge (4/7), V/S</div>');
  document.querySelector('#item-missile-3').closest('.ct-spells-spell')
    .insertAdjacentHTML('beforeend','<div class="ct-spells-spell__notes">3 Charges (4/7), Count: +2, V/S</div>');
 });
 await page.locator('#item-missile-1').click();await page.locator('.wb20-missile-form').waitFor();
 assert.match(await page.locator('[name="slot"]').innerText(),/3 charges; 4 left/,'live-shaped spell row supplies balance without a details panel');
 await finish(false);assert.equal(await page.evaluate(()=>wandCharges),4);assert.equal(await page.evaluate(()=>missilePackets.length),0);cases++;
 await page.evaluate(()=>{
  window.suppressWandUpdate=true;
 });
 await page.locator('#item-missile-1').click();await page.locator('.wb20-missile-form').waitFor();await finish();
 assert.deepEqual(await page.evaluate(()=>[nativeChargeAttempts,nativeWandPipClicks,wandCharges,missilePackets.length]),[0,4,4,1]);
 assert.match(await page.evaluate(()=>warnings.join(' ')),/verified 0 of 1 item charges spent/);
 cases++;
 await page.evaluate(()=>{
  resetSlots();
  packets=[];missilePackets=[];events=[];warnings=[];
  window.addCustomDamages=(owner,damages,types)=>{damages.push('1d6');types.push('Custom');};
  window.handleSpecialSpells=(name,damages,types)=>{damages.push('4');types.push('Empowered Evocation');};
  window.intrusionChecks=[];
  window.wayBeyond20ApplyOccultistIntrusion=async (args,context)=>intrusionChecks.push(context.slotAvailable);
  window.missileCast=wb20CastMissilesFromList({name:'Magic Missile',source:'Wizard',level:1,current:()=>true});
 });
 await page.locator('.wb20-missile-form').waitFor();await finish();
 assert.deepEqual(await page.evaluate(()=>[missilePackets[0].damages,intrusionChecks,wayBeyond20SpellSlotState(1).available]),
     [['3d4+3','1d6','4'],[true],3],'a no-panel cast uses shared damage and slot-feature stages');
 cases++;
 console.log('PASS Magic Missile composed browser: '+cases+' cases; arbitrary target counts, slot once, modern renamed spell rules, item charge buttons/Legacy source, no slot for wand, cancel/failure/stale/empty override.');
};
