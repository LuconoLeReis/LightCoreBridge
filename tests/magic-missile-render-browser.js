const {chromium}=require(process.env.WB20_PLAYWRIGHT || 'playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const page=await browser.newPage();await page.setContent('<body></body>');
 await page.addScriptTag({path:path.join(root,'libs/jquery-3.4.1.min.js')});
 await page.addScriptTag({content:`
 var character={_name:'Test caster'},chrome={runtime:{getURL:p=>p}},gameLogEvents=[],sent=[],RollType={NORMAL:0},WhisperType={NO:0,YES:1,HIDE_NAMES:3};
 function getDiscordChannel(){return null;}function postToDiscord(){return Promise.resolve();}function sendRollRequestToDOM(){}
 function sendCustomEvent(name,payload){gameLogEvents.push({name,payload});}
 function wayBeyond20SendRuntimeMessage(req){sent.push(req);return Promise.resolve({ok:false});}
 var DigitalDiceManager={clearResults(){},isEnabled(){return false;}};
 ${read('src/common/constants.js')}
 ${read('src/common/dice.js')}
 ${read('src/common/roll_renderer.js')}
 ${read('src/dndbeyond/base/dice.js').split('class DNDBPrompter')[0]}
 ${read('src/dndbeyond/content-scripts/magic-missile.js')}
 var dndbeyondDiceRoller=new Beyond20RollRenderer(new DNDBRoller(),{},new DNDBDisplayer());
 dndbeyondDiceRoller.setSettings({'local-roll-display-duration':0,'roll-to-game-log':true});
 `});
 const result=await page.evaluate(async()=>{
  const args={name:'Magic Missile',type:'spell-attack',character:{name:'Test caster',settings:{}},sendMessage:true,whisper:0,
   damages:['1d4+1'],'damage-types':['Force'],rollAttack:false,rollDamage:true};
  wb20MissileApply(args,{level:3,groups:[{name:'Goblin (left)',missiles:4},{name:'Goblin (right)',missiles:1}]});
  const [attacks,rows]=await dndbeyondDiceRoller.buildAttackRolls(args,'');
  await dndbeyondDiceRoller.postDescription(args,'Magic Missile',null,{},'',attacks,[],rows);
  return {attacks:attacks.length,values:rows.map(row=>row[1].total),flags:rows.map(row=>row[2]),conditional:DAMAGE_FLAGS.CONDITIONAL};
 });
 await page.waitForFunction(()=>document.querySelector('#wb20-local-rolls')?.hidden===false);
 const totalText=await page.locator('.beyond20-total-damage:not(.beyond20-conditional-total) .beyond20-roll-total').first().innerText();
 assert.equal(Number(totalText.trim()),result.values.reduce((a,b)=>a+b,0),JSON.stringify({totalText,result}));
 assert.equal(result.attacks,0);assert.ok(result.flags.every(flag=>!(flag&result.conditional)),'parenthesized target names remain additive');
 assert.match(await page.locator('.wb20-local-roll-card').innerText(),/Goblin \(left\).*4 missiles/);
 assert.equal(await page.evaluate(()=>gameLogEvents.filter(e=>e.name==='MBFulfilledRoll').length),1,'one Game Log handoff');
 assert.equal(await page.evaluate(()=>sent.length),1,'one destination packet');
 await page.evaluate(async()=>{
  const args={name:'Magic Missile',character:{name:'Test caster',settings:{}},sendMessage:true,whisper:0,damages:['1d4+1'],'damage-types':['Force']};
  wb20MissileApply(args,{level:1,groups:[{name:'<img src=x onerror="window.injected=true">',missiles:3}]});
  const [attacks,rows]=await dndbeyondDiceRoller.buildAttackRolls(args,'');
  await dndbeyondDiceRoller.postDescription(args,'Magic Missile',null,{},'',attacks,[],rows);
 });
 assert.equal(await page.locator('.wb20-local-roll-card img[src="x"]').count(),0);assert.equal(await page.evaluate(()=>window.injected),undefined);
 console.log('PASS Magic Missile real renderer: arbitrary group subtotals sum to total, target parentheses not conditional, one packet/Game Log event, escaped target labels.');
}finally{await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
