const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
module.exports=async function(page,root,src,fn){
 const read=p=>fs.readFileSync(path.join(root,p),'utf8');
 await page.addScriptTag({content:`var WhisperType={YES:1};var familiarStore={},globalStore={},nextHP=0,hpCount=0,freePaid=0,castCounter=0,selectCanceled=false;
 owner._level=4;owner.getSetting=(k,d)=>familiarStore[k]??d;owner.getGlobalSetting=(k,d)=>k==='waybeyond20-secondary-attacks'?secondary:k==='auto-roll-damage'?autoDamage:globalStore[k]??d;
 owner.getDict=()=>({name:'Caster'});owner.setGlobalSettings=s=>{globalStore=s;};owner.mergeCharacterSettings=async(p,cb)=>{Object.assign(familiarStore,p);cb?.(familiarStore);};
 function wb20RuleText(v){return String(v||'').replace(/\\s+/g,' ').trim();}
 function wb20CurrentFeatureRules(){return [{name:'Familiar Friend (Charisma)',text:'You always have the Find Familiar spell prepared. Cast without a spell slot or Material components. Your familiar’s HP max and current HP are increased by 8. A skill in which you have proficiency while your familiar is within 5 ft. of you gains Advantage on the check.'}];}
 function uuidv4(){return 'familiar-'+(++castCounter);}function wayBeyond20ScheduleActiveEffectBadgeRefresh(){}
 async function mergeSettings(p,cb){Object.assign(globalStore,p);cb?.(globalStore);}function resetHijackQuickRollState(){}
 function wayBeyond20SpellRowLevel(row){return Number(row.dataset.level);}
 const wayBeyond20NativeCastReplays=new WeakSet();
 function wayBeyond20RollAlreadyHasAdvantage(){return false;}
 async function wb20PickFamiliarForm(){return selectCanceled?null:{base:{name:'Owl',hp:1,formula:'1d4-1'},type:'Fey',familiarName:'Sparrow',appearance:'songbird'};}
 dndbeyondDiceRoller.queryGeneric=async()=>advisoryChoice;var advisoryChoice='cancel';
 dndbeyondDiceRoller._roller={roll:f=>({formula:f,total:nextHP}),resolveRolls:async()=>{hpCount++;}};
 function resetFamiliar(){character=owner;secondary=false;managed=false;autoDamage=true;resetSlots();failCast=false;throwCast=false;selectCanceled=false;ritualMode='normal';freePaid=0;hpCount=0;familiarStore={};events=[];packets=[];key_modifiers={};
 document.querySelector('.ct-sidebar__header-parent').textContent='Familiar Friend (Charisma)';document.querySelector('.ct-spell-name').textContent='Find Familiar';
 document.querySelector('.ct-spell-detail__description').textContent='You gain the service of a familiar. Within 100 feet of you, communicate telepathically. As a Bonus Action, see through the familiar. A spell with a range of touch requires a Reaction to deliver. A familiar can’t attack. As a Magic action, temporarily dismiss it. Reappear in an unoccupied space within 30 feet. One Familiar Only.';
 document.querySelector('.ct-spell-caster__modifiers--damages')?.remove();document.querySelector('.ct-spell-caster__casting-level-current').textContent='1st Level';
 document.querySelector('.ct-spell-caster__casting-action button').textContent='Use';
 document.querySelector('#native-familiar')?.remove();var row=document.createElement('div');row.id='native-familiar';row.className='ct-spells-spell';row.dataset.level='1';
 row.innerHTML='<span class="ct-spell-name">Find Familiar</span><span class="ct-spells-spell__meta">Familiar Friend (Charisma)</span><div class="ct-spells-spell__action"><button>Use</button></div>';
 row.querySelector('button').onclick=()=>{freePaid++;row.querySelector('button').disabled=true;};document.body.append(row);}
 `});
 for(const name of ['wayBeyond20NativeSpellIdentity','wayBeyond20CommitNativeSpellCast'])await page.addScriptTag({content:fn(src,name)});
 await page.addScriptTag({content:read('src/dndbeyond/content-scripts/familiars.js')});
 let cases=0;
 await page.evaluate(async()=>{resetFamiliar();await execute('ct-spell-pane');});
 assert.deepEqual(await page.evaluate(()=>[freePaid,wayBeyond20SpellSlotState(1).available,hpCount,wb20Companions()[0]?.hp]),[1,4,1,9]);cases++;
 for(const flag of ['selectCanceled','failCast']) {
  await page.evaluate(async flag=>{resetFamiliar();window[flag]=true;await execute('ct-spell-pane');},flag);
  assert.deepEqual(await page.evaluate(()=>[freePaid,wayBeyond20SpellSlotState(1).available,hpCount,wb20Companions().length]),[0,4,0,0]);cases++;
 }
 await page.evaluate(async()=>{resetFamiliar();ritualMode='ritual';await execute('ct-spell-pane');});
 assert.deepEqual(await page.evaluate(()=>[freePaid,wayBeyond20SpellSlotState(1).available,hpCount]),[0,4,1]);cases++;
 await page.evaluate(async()=>{resetFamiliar();document.querySelector('.ct-spell-caster__casting-action button').textContent='Cast';await execute('ct-spell-pane');});
 assert.deepEqual(await page.evaluate(()=>[freePaid,wayBeyond20SpellSlotState(1).available,hpCount]),[0,3,1]);cases++;
 await page.evaluate(async()=>{resetFamiliar();await rollSpell(true);});
 assert.deepEqual(await page.evaluate(()=>[freePaid,wayBeyond20SpellSlotState(1).available,hpCount]),[0,4,0]);cases++;
 await page.evaluate(async()=>{resetFamiliar();document.querySelector('#native-familiar button').disabled=true;await execute('ct-spell-pane');});
 assert.deepEqual(await page.evaluate(()=>[freePaid,hpCount,packets.length]),[0,0,0]);cases++;
 await page.evaluate(async()=>{resetFamiliar();advisoryChoice='proceed';document.querySelector('#native-familiar button').disabled=true;await execute('ct-spell-pane');});
 assert.deepEqual(await page.evaluate(()=>[freePaid,wayBeyond20SpellSlotState(1).available,hpCount,packets.length]),[0,4,1,1]);cases++;
 for(const useSecondary of [false,true]) {
 await page.evaluate(async useSecondary=>{document.querySelector('.ct-spell-caster__modifiers--healing')?.remove();resetFamiliar();await execute('ct-spell-pane');var f=wb20Companions()[0];
 document.querySelector('.ct-spell-name').textContent='Cure Wounds';document.querySelector('.ct-spell-detail__description').textContent='A creature you touch regains Hit Points.';
 document.querySelector('.ct-spell-caster__casting-action button').textContent='Cast';
 propertyListToDict=()=>({'Range/Area':'Touch','Casting Time':'1 Action','Components':'V/S'});window.handleSpecialHealingSpells=()=>{};
 var healing=document.createElement('div');healing.className='ct-spell-caster__modifiers--healing';healing.innerHTML='<div class="ct-spell-caster__modifier--hp"><span class="ct-spell-caster__modifier-amount">2d8+5</span></div>';document.querySelector('.ct-spell-pane').append(healing);
 secondary=useSecondary;wb20FamiliarDelivery.set(owner,{revision:f.revision,busy:false});window.deliveryPrompts=0;dndbeyondDiceRoller.queryGeneric=async()=>{deliveryPrompts++;return 'deliver';};await execute('ct-spell-pane');},useSecondary);
 assert.deepEqual(await page.evaluate(()=>[deliveryPrompts,wb20Companions()[0].reaction,wayBeyond20SpellSlotState(1).available]),[1,0,3],'standalone cast retains familiar delivery identity and charges one slot and one familiar Reaction; secondary='+useSecondary);cases++;
 }
 await page.addScriptTag({content:read('src/dndbeyond/content-scripts/familiar-extras.js')});
 const extrasResult=await page.evaluate(async()=>{
  const original=wb20SyncFamiliarExtras,calls=[];
  wb20SyncFamiliarExtras=async(o,castId)=>{
   let released=false;
   await Promise.race([wb20ResourceLocked(async()=>{released=true;},o),new Promise((_,reject)=>setTimeout(()=>reject(Error('Extras still owns the resource lock')),1000))]);
   calls.push({paid:freePaid,status:wb20Companions()[0]?.status,castId,released});return true;
  };
  resetFamiliar();document.querySelector('.ct-spell-caster__modifiers--healing')?.remove();
  propertyListToDict=()=>({'Range/Area':'10 ft.','Casting Time':'1 Hour','Components':'V/S/M'});
  try {await execute('ct-spell-pane');return {calls,paid:freePaid,castId:wb20Companions()[0]?.castId};}
  finally {wb20SyncFamiliarExtras=original;}
 });
 assert.equal(extrasResult.paid,1);
 assert.deepEqual(extrasResult.calls,[{paid:1,status:'present',castId:extrasResult.castId,released:true}], 'actual casting dispatch synchronizes once after familiar save and native payment, with the resource lock released');cases++;
 for(const name of ['wayBeyond20NativeSpellPaneMatches','wayBeyond20RunNativeSpellCast'])
     await page.addScriptTag({content:fn(src,name)});
 await page.addScriptTag({content:`
 var directPaneClicks=0;
 function setupFamiliarList(action,level){
     resetFamiliar();warnings=[];directPaneClicks=0;
     wb20SyncFamiliarExtras=async()=>true;
     document.querySelector('.ct-spell-pane')?.classList.remove('ct-spell-pane');
     const row=document.querySelector('#native-familiar');
     row.dataset.level=level;
     row.querySelector('button').textContent=action;
     row.querySelector('.ct-spell-name').onclick=()=>directPaneClicks++;
     return row;
 }
 `});
 for(const [action,level,cancel,fail,expected] of [
     ['Cast',1,false,false,[0,3,4,1,1,0]],
     ['1stCast',3,false,false,[0,4,3,1,1,0]],
     ['Use',1,false,false,[1,4,4,1,1,0]],
     ['Cast',1,true,false,[0,4,4,0,0,0]],
     ['Cast',1,false,true,[0,4,4,0,0,0]]
 ]){
     const result=await page.evaluate(async ([action,level,cancel,fail])=>{
         document.querySelector('.ct-spell-detail')?.parentElement.classList.add('ct-spell-pane');
         const row=setupFamiliarList(action,level);
         selectCanceled=cancel;failCast=fail;
         await wayBeyond20RunNativeSpellCast(row,action.toLowerCase());
         return [freePaid,wayBeyond20SpellSlotState(1).available,wayBeyond20SpellSlotState(3).available,
             hpCount,wb20Companions().length,directPaneClicks];
     },[action,level,cancel,fail]);
     assert.deepEqual(result,expected,`${action} level ${level}, cancel=${cancel}, failed-send=${fail}`);
     cases++;
 }
 for(const [name,source] of [['Find Familiar','Bard • Familiar Friend (Charisma)'],['Find Familiar*','Wizard'],['Find Familiar','']]){
     const result=await page.evaluate(async ([name,source])=>{
         document.querySelector('.ct-spell-detail').parentElement.classList.add('ct-spell-pane');
         const row=setupFamiliarList('Cast',1);
         row.querySelector('.ct-spell-name').textContent=name;
         row.querySelector('.ct-spells-spell__meta').textContent=source;
         await wayBeyond20RunNativeSpellCast(row,'cast');
         return [wayBeyond20SpellSlotState(1).available,wb20Companions().length,directPaneClicks];
     },[name,source]);
     assert.deepEqual(result,[3,1,0],name+' / '+source);cases++;
 }
 await page.addScriptTag({content:read('src/dndbeyond/content-scripts/quick-list.js')});
 const chooser=await page.evaluate(async()=>{
     document.querySelector('.ct-spell-detail').parentElement.classList.add('ct-spell-pane');
     const row=setupFamiliarList('Cast',1);
     row.querySelector('.ct-spells-spell__meta').textContent='Bard • Familiar Friend (Charisma)';
     familiarStore['waybeyond20-all-actions']=true;
     const spellsTab={textContent:'Spells'};
     wayBeyond20ActiveCharacterSheetTab=()=>spellsTab;
     window.wayBeyond20NativeCastPending=false;
     window.wayBeyond20RefreshCombinedActions=()=>{};
     window.wayBeyond20EscapeFollowupText=value=>String(value);
     const originalVisit=wb20QuickVisitSpells;
     wb20QuickVisitSpells=async handler=>handler(wb20QuickReadSpells());
     const headings=[];
     dndbeyondDiceRoller._prompter={prompt:async(title,html)=>{
         headings.push(title);
         return $(html);
     }};
     try{
         const key=wb20QuickIndividualSpells(wb20QuickReadSpells())[0].key;
         wb20QuickObserveSpells();
         const pending=!!wb20QuickSession().descriptionTimer;
         await wb20QuickCastIndividual(key);
         return {headings,pending,slots:wayBeyond20SpellSlotState(1).available,pane:directPaneClicks,hp:wb20Companions()[0]?.hp};
     }finally{wb20QuickVisitSpells=originalVisit;}
 });
 assert.deepEqual(chooser,{headings:['Cast Find Familiar'],pending:false,slots:3,pane:0,hp:9});cases++;
 const rules = await page.evaluate(async()=>{
     const row=setupFamiliarList('Cast',1), identity=wayBeyond20NativeSpellIdentity(row);
     const text='You gain the service of a familiar. Choose an Owl or another Beast with a Challenge Rating of 0. It is a Celestial, Fey, or Fiend (your choice) instead of a Beast. As a Magic action, temporarily dismiss it. You can also dismiss it forever. One Familiar Only.';
     await wb20CastFamiliarFromList(identity,'cast',text);
     const familiar=wb20Companions()[0];
     return [familiar.rules.text===text,familiar.rules.types,familiar.rules.beastCR0,wb20FamiliarDismissalControls(familiar).forever];
 });
 assert.deepEqual(rules,[true,['Celestial','Fey','Fiend'],true,'Dismiss permanently']);cases++;
 for(const [mode,expected] of [['ritual',[4,1,1,0]],['display',[4,0,1,0]],['empty',[0,0,0,0]]]){
     const result=await page.evaluate(async(mode)=>{
         document.querySelector('.ct-spell-detail').parentElement.classList.add('ct-spell-pane');
         const row=setupFamiliarList('Cast',1);
         if(mode==='empty'){
             document.querySelectorAll('#slots [data-level="1"]').forEach(box=>box.setAttribute('aria-checked','true'));
             dndbeyondDiceRoller.queryGeneric=async()=> 'cancel';
         }else ritualMode=mode;
         await wayBeyond20RunNativeSpellCast(row,'cast');
         return [wayBeyond20SpellSlotState(1).available,hpCount,packets.length,directPaneClicks];
     },mode);
     assert.deepEqual(result,expected,mode);
     cases++;
 }
 await page.addScriptTag({content:fn(src,'wayBeyond20ReadSpellRow')});
 const plain = await page.evaluate(async()=>{
     document.querySelector('.ct-spell-detail').parentElement.classList.add('ct-spell-pane');
     const row=setupFamiliarList('Cast',1);
     row.querySelector('.ct-spell-name').textContent='Test Ray';
     row.querySelector('.ct-spells-spell__meta').textContent='Wizard';
     row.insertAdjacentHTML('beforeend','<div class="ct-spells-spell__attacking">+7</div><div class="ct-spells-spell__activation">1 Action</div><div class="ct-spells-spell__damage"><div class="ddbc-damage"><span class="ddbc-damage__value">1d8</span><i class="ddbc-damage-type-icon" aria-label="Cold damage"></i></div></div>');
     const accepted=await wayBeyond20RunNativeSpellCast(row,'cast');
     return [accepted,freePaid,packets[0]?.type,packets[0]?.name,directPaneClicks,hpCount];
 });
 assert.deepEqual(plain,[true,1,'spell-attack','Test Ray',0,0]);cases++;
 console.log('PASS familiar cast composition: '+cases+' cases; actual execute/rollSpell/resource transaction, free use, slot, ritual, cancel and display.');
};
