const {chromium}=require(process.env.WB20_PLAYWRIGHT || 'playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=process.env.WB20_SOURCE_ROOT || path.resolve(__dirname,'..');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setContent('<button role="radio">Extras</button><div class="ct-extras"><button>Manage Extras</button><div id="rows"></div></div><div id="sidebar"></div>');
  await page.addScriptTag({content:`
   var alerts=[],records=[],saved={},serial=0,collapseNext=false,openCount=0;
   var character={_id:'test'},owner=character;
   var familiar={owner:'test',castId:'cast-1',kind:'familiar',status:'present',name:'Testwing',appearance:'songbird',hp:33,maxHP:33,base:{name:'Owl',source:'Monster Manual',url:'https://www.dndbeyond.com/monsters/1-owl'}};
   function wb20Companions(o){return o===character?[familiar]:[];}
   async function wb20SaveFamiliar(o,c){if(o!==character)return false;familiar=c;saved=JSON.parse(JSON.stringify(c));return true;}
   var alertify={success:s=>alerts.push(s),warning:s=>alerts.push(s)};
   function wayBeyond20CharacterSheetTab(name){return document.querySelector('button[role=radio]');}
   function draw(){document.querySelector('#rows').innerHTML='';for(const record of records){
     const row=document.createElement('div');row.className='ct-extra-row';row.dataset.testId=record.id;
     row.innerHTML='<div class="ct-extra-row__name"><span class="ddbc-extra-name"></span></div><span class="ct-extra-row__hp-value--current"></span><span class="ct-extra-row__hp-value--total"></span>';
     row.querySelector('.ddbc-extra-name').textContent=record.name;
     row.querySelector('.ct-extra-row__hp-value--current').textContent=record.hp;
     row.querySelector('.ct-extra-row__hp-value--total').textContent=record.maxHP;
     row.querySelector('.ct-extra-row__name').onclick=()=>open(record);document.querySelector('#rows').append(row);
   }}
   function open(record){const sidebar=document.querySelector('#sidebar');openCount++;
     if(collapseNext){
       collapseNext=false;
       setTimeout(()=>{
         sidebar.innerHTML='<div role="dialog" aria-label="Information Sidebar"><button aria-label="Show sidebar">Show sidebar</button></div>';
         sidebar.querySelector('button').onclick=()=>open(record);
       },150);
       return;
     }
     sidebar.innerHTML='<div role="dialog" aria-label="Information Sidebar"><button aria-label="Hide sidebar">Hide sidebar</button><div class="native-creature-card"><h1 class="ct-sidebar__heading"></h1><span id="customize">Customize</span><div id="editor"></div><div class="ddbc-collapsible__heading" id="hp">Hit Points</div><div id="hp-editor"></div><p>Flyby. Familiar cannot attack.</p><img alt="Owl"></div></div>';
     sidebar.querySelector('h1').textContent=record.name;sidebar.querySelector('button').onclick=()=>{sidebar.innerHTML='';};
     sidebar.querySelector('#customize').onclick=()=>{const editor=sidebar.querySelector('#editor');editor.innerHTML='<div class="ct-customize-data-editor__property ct-customize-data-editor__property--name"><input><div class="ct-customize-data-editor__property-label">Name</div></div><div class="ct-value-editor__property"><div class="ct-value-editor__property-label">Max HP</div><input type="number"></div><div class="ct-value-editor__property"><div class="ct-value-editor__property-label">Notes</div><input type="text"></div>';
       const inputs=editor.querySelectorAll('input');inputs[0].value=record.name;inputs[1].value=record.maxHP;inputs[2].value=record.notes;
       inputs[0].addEventListener('change',e=>{record.name=e.target.value;sidebar.querySelector('h1').textContent=record.name;draw();});
       inputs[1].addEventListener('change',e=>{const missing=record.maxHP-record.hp;record.maxHP=Number(e.target.value);record.hp=Math.max(0,record.maxHP-missing);draw();});
       inputs[2].addEventListener('change',e=>{record.notes=e.target.value;});
     };
     sidebar.querySelector('#hp').onclick=()=>{sidebar.querySelector('#hp-editor').innerHTML='<input type="number" data-testid="current-hp-input">';const input=sidebar.querySelector('[data-testid="current-hp-input"]');input.value=record.hp;input.addEventListener('change',e=>{record.hp=Number(e.target.value);draw();});};
   }
   document.querySelector('.ct-extras > button').onclick=()=>{document.querySelector('#sidebar').innerHTML='<div role="dialog" aria-label="Information Sidebar"><h1>Manage Extras</h1><div id="category"></div><div id="choices"></div><div id="catalog"></div></div>';
     const sidebar=document.querySelector('#sidebar');
     setTimeout(()=>{
     if(!sidebar.querySelector('#category'))return;
     sidebar.querySelector('#category').innerHTML='<button id="extra-categoryButton" role="combobox" aria-controls="extra-categoryDropdown">Category</button>';
     sidebar.querySelector('[role=combobox]').onclick=()=>{sidebar.querySelector('#choices').innerHTML='<div id="extra-categoryDropdown"><label><input type="radio" name="extra-category" value="2">Familiar</label></div>';sidebar.querySelector('label').onclick=()=>{
       sidebar.querySelector('#choices').innerHTML='<input placeholder="Name, Type, Subtype, Habitat, Tag, etc.">';
       sidebar.querySelector('input').addEventListener('change',()=>{sidebar.querySelector('#catalog').innerHTML='<div class="ddbc-collapsible__header-content"><div class="ddbc-collapsible__heading">Owl</div><span class="styles_name__test">Monster Manual</span><button>Add</button></div>';
         sidebar.querySelector('#catalog button').onclick=()=>{records.push({id:++serial,name:'Owl',hp:1,maxHP:1,notes:''});draw();};
       });
     };};
     },150);
   };
   var wayBeyond20NativeCastPending=false;function wb20ValidFamiliarProfile(p){return p;}
   var consent=false;async function wayBeyond20ConfirmChoice(){return consent;}
  `});
  const characterSource=fs.readFileSync(path.join(root,'src/dndbeyond/content-scripts/character.js'),'utf8');
  const sidebarStart=characterSource.indexOf('function wayBeyond20ShowNativeSheetSidebar(');
  const sidebarEnd=characterSource.indexOf('function wayBeyond20RestoreCharacterSheetTab(',sidebarStart);
  assert.ok(sidebarStart>=0 && sidebarEnd>sidebarStart);
  await page.addScriptTag({content:characterSource.slice(sidebarStart,sidebarEnd)});
  await page.addScriptTag({path:path.join(root,'src/dndbeyond/content-scripts/familiar-extras.js')});
  await page.evaluate(()=>{
    window.nativeInlineConsent=wb20ConfirmFamiliarInSidebar;
    window.fixtureInlineConsent=(...args)=>{
      const pending=nativeInlineConsent(...args);
      document.querySelectorAll('[data-wb20-familiar-question] button')[consent ? 0 : 1]?.click();
      return pending;
    };
    wb20ConfirmFamiliarInSidebar=fixtureInlineConsent;
  });
  assert.equal(await page.evaluate(()=>wb20SyncFamiliarExtras(owner,'cast-1')),true);
  assert.deepEqual(await page.evaluate(()=>records.map(r=>[r.name,r.hp,r.maxHP])),[['Testwing',33,33]]);
  assert.match(await page.evaluate(()=>records[0].notes),/songbird/);
  assert.equal(await page.evaluate(()=>wb20SyncFamiliarExtras(owner,'cast-1')),true);
  assert.equal(await page.evaluate(()=>records.length),1,'retry must update its own linked record, not add another');
  assert.equal(await page.evaluate(async()=>{records[0].hp=9;familiar={...familiar,castId:'cast-2',hp:32,maxHP:32};return wb20SyncFamiliarExtras(owner,'cast-2');}),true);
  assert.deepEqual(await page.evaluate(()=>records.map(r=>[r.name,r.hp,r.maxHP])),[['Testwing',32,32]],'resummon resets native damage to the newly rolled HP');
  assert.equal(await page.evaluate(async()=>{delete familiar.nativeExtra;consent=false;return wb20SyncFamiliarExtras(owner);}),false,'existing name requires consent before linking');
  assert.equal(await page.evaluate(()=>records.length),1);
  assert.equal(await page.evaluate(async()=>{
    const rows=document.querySelector('#rows'),group=document.createElement('div');
    group.className='ct-content-group';
    group.innerHTML='<div class="ct-content-group__header">Familiar</div>';
    rows.before(group);group.append(rows);
    records[0].name='Owl';draw();delete familiar.nativeExtra;consent=true;
    return wb20SyncFamiliarExtras(owner);
  }),true,'a native base-form Owl in the Familiar section can be linked with consent');
  assert.deepEqual(await page.evaluate(()=>records.map(r=>r.name)),['Testwing'],'linking the existing Owl does not add a second creature');
  assert.equal(await page.evaluate(async()=>{consent=true;return wb20SyncFamiliarExtras(owner);}),true,'confirmed existing native Owl is linked without a duplicate');
  assert.equal(await page.evaluate(()=>{const other={_id:'other'};return wb20SyncFamiliarExtras(other);}),false);
  assert.equal(await page.evaluate(()=>wb20SyncFamiliarExtras(owner,'old-cast')),false);
  assert.equal(await page.evaluate(async()=>{familiar={...familiar,hp:null};return wb20SyncFamiliarExtras(owner);}),false);
  assert.equal(await page.evaluate(()=>records.length),1);
  assert.equal(await page.evaluate(async()=>{familiar={...saved};records[0].notes='Unrelated creature';consent=false;return wb20SyncFamiliarExtras(owner);}),false);
  assert.deepEqual(await page.evaluate(()=>records.map(r=>[r.name,r.hp,r.maxHP])),[['Testwing',32,32]],'unlinked creature must remain untouched');
  await page.evaluate(()=>{alertify=undefined;});
  await page.addScriptTag({path:path.join(root,'libs/jquery-3.4.1.min.js')});
  await page.addScriptTag({path:path.join(root,'libs/alertify.min.js')});
  for(const css of ['libs/css/alertify.css','libs/css/alertify-themes/default.css'])await page.addStyleTag({path:path.join(root,css)});
  const confirmSource=fs.readFileSync(path.join(root,'src/dndbeyond/content-scripts/character.js'),'utf8');
  const confirmStart=confirmSource.indexOf('function wayBeyond20ConfirmChoice('),confirmEnd=confirmSource.indexOf('\nfunction ',confirmStart+1);
  assert.ok(confirmStart>=0 && confirmEnd>confirmStart);
  await page.addScriptTag({content:confirmSource.slice(confirmStart,confirmEnd)+'\nwindow.actualNativeConfirm=wayBeyond20ConfirmChoice;alertify.defaults.transition="zoom";'});
  const extract=(file,name)=>{const s=fs.readFileSync(path.join(root,file),'utf8'),a=s.search(new RegExp('^(?:async )?function '+name+'\\(','m'));assert.ok(a>=0,name);const next=s.slice(a+1).search(/^(?:(?:async )?function |const |let |var |class )/m);return s.slice(a,next<0?undefined:a+1+next);};
  for(const [file,name] of [['src/common/utils.js','wayBeyond20Prompt'],['src/common/utils.js','initializeAlertify'],['src/dndbeyond/content-scripts/feature-activations.js','wb20FeatureEscape'],['src/dndbeyond/content-scripts/feature-activations.js','wb20FeatureForm']])await page.addScriptTag({content:extract(file,name)});
  await page.addScriptTag({content:'var dndbeyondDiceRoller={_prompter:{prompt:wayBeyond20Prompt}};initializeAlertify();'});
  // In overlay mode, an outside pointerdown dismisses the native sidebar.
  // A real click on the embedded confirmation must complete without a second open.
  await page.evaluate(()=>{
    delete familiar.nativeExtra;
    collapseNext=true;
    wb20ConfirmFamiliarInSidebar=nativeInlineConsent;
    window.collapseOnOutside=event=>{
      if(!event.target.closest('#sidebar')) document.querySelector('#sidebar').replaceChildren();
    };
    document.addEventListener('pointerdown',collapseOnOutside);
    window.trustedLink=wb20SyncFamiliarExtras(owner);
  });
  await page.getByRole('group',{name:'Link existing familiar'}).getByRole('button',{name:'Link and update',exact:true}).waitFor();
  const opensAtConsent=await page.evaluate(()=>openCount);
  await page.getByRole('group',{name:'Link existing familiar'}).getByRole('button',{name:'Link and update',exact:true}).click();
  assert.equal(await page.evaluate(()=>trustedLink),true,'overlay consent must complete the link');
  assert.equal(await page.evaluate(()=>openCount),opensAtConsent,'consent must not reopen the native sidebar');
  assert.match(await page.evaluate(()=>records[0].notes),/Unrelated creature \/ LightCore familiar/);
  await page.evaluate(()=>{
    document.removeEventListener('pointerdown',collapseOnOutside);
    wb20ConfirmFamiliarInSidebar=fixtureInlineConsent;
    wb20FeatureForm=undefined;
  });
  assert.equal(await page.evaluate(async()=>{
    records[0].notes='Keep this note';draw();consent=true;
    return wb20SyncFamiliarExtras(owner);
  }),true,'explicit consent can repair a removed native link marker');
  assert.match(await page.evaluate(()=>records[0].notes),/^Keep this note/);
  assert.equal(await page.evaluate(()=>records.length),1);
  // An Add accepted by DDB but interrupted before customization must never be repeated on retry.
  await page.evaluate(()=>{
    records=[];draw();document.querySelector('#sidebar').innerHTML='';
    consent=true;
    familiar={...familiar,nativeExtra:null,nativeExtraAddStarted:null,hp:33,maxHP:33};
    wayBeyond20ConfirmChoice=async()=>true;
  });
  assert.equal(await page.evaluate(async()=>{
    const customize=wb20FamiliarNativeCustomize;wb20FamiliarNativeCustomize=async()=>{throw Error('modeled pane interruption after Add');};
    try{return await wb20SyncFamiliarExtras(owner);}finally{wb20FamiliarNativeCustomize=customize;}
  }),false);
  assert.equal(await page.evaluate(()=>records.length),1);
  assert.equal(await page.evaluate(()=>wb20SyncFamiliarExtras(owner)),true);
  assert.equal(await page.evaluate(()=>records.length),1,'recovery links the pending Add instead of creating a duplicate');
  // A player click while the pending Add is being saved stops the sync before Add. Nothing was
  // added, so a later retry must be able to add it once the player confirms it is missing.
  await page.evaluate(()=>{records=[];draw();document.querySelector('#sidebar').innerHTML='';familiar={...familiar,nativeExtra:null,nativeExtraAddStarted:null};});
  await page.evaluate(()=>{
    const save=wb20SaveFamiliar;
    wb20SaveFamiliar=async(o,c)=>{wb20SaveFamiliar=save;const saved=await save(o,c);await new Promise(resolve=>{window.finishIntent=resolve;});return saved;};
    window.interruptedAdd=wb20SyncFamiliarExtras(owner);
  });
  await page.waitForFunction(()=>window.finishIntent);
  await page.mouse.click(5,5);
  assert.equal(await page.evaluate(()=>{finishIntent();return interruptedAdd;}),false);
  assert.equal(await page.evaluate(()=>records.length),0,'the interrupted sync added nothing');
  assert.equal(await page.evaluate(()=>{wayBeyond20ConfirmChoice=async()=>false;return wb20SyncFamiliarExtras(owner);}),false);
  assert.equal(await page.evaluate(()=>records.length),0,'declining adds nothing');
  assert.equal(await page.evaluate(()=>{wayBeyond20ConfirmChoice=async()=>true;return wb20SyncFamiliarExtras(owner);}),true,'the player can add it on retry');
  assert.equal(await page.evaluate(()=>records.length),1);
  // A rename can persist before its second link write fails. Checked saves plus marker recovery permit retry.
  await page.evaluate(()=>{records=[];draw();document.querySelector('#sidebar').innerHTML='';familiar={...familiar,nativeExtra:null,nativeExtraAddStarted:null};});
  assert.equal(await page.evaluate(async()=>{
    const save=wb20SaveFamiliar;let calls=0;wb20SaveFamiliar=async(o,c)=>++calls===3?false:save(o,c);
    try{return await wb20SyncFamiliarExtras(owner);}finally{wb20SaveFamiliar=save;}
  }),false);
  assert.equal(await page.evaluate(()=>records[0].name),'Testwing');
  assert.equal(await page.evaluate(()=>wb20SyncFamiliarExtras(owner)),true);
  assert.equal(await page.evaluate(()=>records.length),1);
  await page.evaluate(()=>{
    const row=document.createElement('div');row.className='ct-spells-spell';row.innerHTML='<button>Use</button>';document.body.append(row);
    window.wayBeyond20NativeSpellIdentity=()=>({name:'Find Familiar',level:1});
    window.nativeCasts=[];
    window.wayBeyond20RunNativeSpellCast=async(row,action)=>nativeCasts.push({action,profile:wb20FamiliarSummonChoices.get(character)});
  });
  assert.equal(await page.evaluate(()=>wb20SummonSavedFamiliar({name:'Testwing',url:'owl'},owner)),true);
  assert.deepEqual(await page.evaluate(()=>nativeCasts),[{action:'use',profile:{name:'Testwing',url:'owl'}}]);
  assert.deepEqual(await page.evaluate(()=>[wayBeyond20NativeCastPending,wb20FamiliarSummonChoices.has(character)]),[false,false]);
  assert.equal(await page.evaluate(()=>wb20SummonSavedFamiliar({name:'Testwing'},{})),false);
  assert.equal(await page.evaluate(()=>{wayBeyond20NativeCastPending=true;return wb20SummonSavedFamiliar({name:'Testwing'},owner);}),false);
  assert.deepEqual(errors,[]);
  const picker=await browser.newPage();
  await picker.setContent('<section data-familiar-plan="saved-plan"><select name="saved-familiar"><option value="">New</option><option value="0">Testwing</option></select><select name="familiar-form"><option value="0">Cat</option><option value="1">Owl</option></select><input name="familiar-name"><input name="familiar-appearance"><select name="familiar-type"><option>Celestial</option><option>Fey</option></select></section>');
  await picker.addScriptTag({content:'var character={};'});
  await picker.addScriptTag({path:path.join(root,'src/dndbeyond/content-scripts/familiar-profiles.js')});
  await picker.addScriptTag({path:path.join(root,'src/dndbeyond/content-scripts/familiar-extras.js')});
  await picker.evaluate(()=>{
    const profile={name:'Testwing',url:'owl',appearance:'songbird',creatureType:'Fey'};
    wb20FamiliarPickerPlans.set('saved-plan',{profiles:[profile],forms:[{url:'cat'},{url:'owl'}]});
    wb20FamiliarSummonChoices.set(character,profile);
    wb20WireFamiliarPicker(document.querySelector('section'));
  });
  assert.deepEqual(await picker.locator('input,select').evaluateAll(els=>els.map(el=>el.value)),['0','1','Testwing','songbird','Fey'],'saved profile starts the real picker with all saved fields selected');
  await picker.close();
  console.log('PASS familiar native Extras: create, exact name/HP, appearance notes, linked retry, wrong owner, stale cast, unknown HP, unlinked refusal. Native DDB controls modeled.');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
