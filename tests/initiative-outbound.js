// Real renderer, serialization and VTT adapters; fake transport APIs, no live rolls.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=process.env.WB20_SOURCE_ROOT||path.resolve(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
function fn(name,text){const a=text.search(new RegExp(`^(?:async )?function ${name}\\(`,'m'));assert(a>=0,name);return text.slice(a,text.indexOf('\n}',a)+2);}
(async()=>{
 const ctx=vm.createContext({console,Promise,Math,Number,getDiscordChannel:()=>null,postToDiscord:async()=>undefined,
  sendRollRequestToDOM:p=>ctx.packet=JSON.parse(JSON.stringify(p))});
 const enums=read('src/common/settings.js').split('const options_list =')[0];
 vm.runInContext(enums,ctx);
 vm.runInContext(read('src/common/dice.js')+'\nthis.Roll=DNDBRoll;',ctx);
 vm.runInContext(read('src/common/roll_renderer.js')+'\nthis.Renderer=Beyond20RollRenderer;',ctx);
 const displaySource=read('src/dndbeyond/base/dice.js');
 vm.runInContext(displaySource.slice(displaySource.indexOf('class DNDBDisplayer'),displaySource.indexOf('class DNDBRoller'))+'\nthis.Display=DNDBDisplayer;',ctx);
 const display=new ctx.Display();display.postHTML=()=>{};
 const roller={roll:(formula,data)=>new ctx.Roll(formula,data),resolveRolls:async(name,rolls)=>{
  for(const r of rolls){for(const d of r.dice){d._rolls=[{roll:20}];d.calculateTotal();}r.calculateTotal();}
 }};
 const renderer=new ctx.Renderer(roller,null,display);
 const roll20Text=read('src/roll20/content-script.js');
 const r20=vm.createContext({console,settings:{'initiative-tracker':true},convertRollToText:(whisper,r)=>String(r.total),
  template:(request,type,props)=>{r20.props=props;return JSON.stringify(props);},displayExtraInfo:()=>'',postChatMessage:()=>true,wayBeyond20SendResolvedDamageToDDB(){}});
 vm.runInContext(fn('handleOGLRenderedRoll',roll20Text),r20);
 const foundry=vm.createContext({console:{log(){}},settings:{'initiative-tracker':true},Hooks:{call:()=>true},
  roll_renderer:{_displayer:{postHTML:async(...args)=>{foundry.chat=args;return true;}}},
  addInitiativeToCombat:r=>{foundry.initiative=r.total;},sendCustomEvent(){}});
 vm.runInContext(fn('handleRenderedRoll',read('src/fvtt/page-script.js')),foundry);
 const ts=vm.createContext({crypto:require('node:crypto').webcrypto});vm.runInContext(read('src/talespire/bridge.js'),ts);
 for(const modifier of ['+4','+4.16','-1','+0']){
  const request={type:'initiative',initiative:modifier,character:{name:'Fixture'},advantage:0,whisper:0};
  const result=await renderer.rollInitiative(request);const p=ctx.packet;
  const expected=20+Number(modifier);
  assert.equal(result.total,expected);assert.equal(p.attack_rolls[0].total,expected,'outgoing serialized result includes full modifier');
  assert.equal(p.request.initiative,modifier);assert.match(p.attack_rolls[0].formula,/1d20/);
  await r20.handleOGLRenderedRoll(p);assert.equal(r20.props.r1,String(expected));assert.equal(r20.props.initiative,`[[${expected} &{tracker}]]`);
  await foundry.handleRenderedRoll(p);assert.equal(foundry.chat[9][0].total,expected);assert.equal(foundry.initiative,expected);
  const packet=ts.wayBeyond20TaleSpirePacket(p);assert.equal(packet.rows[0].total,expected,'TaleSpire packet preserves modifier and tiebreaker');
 }
 console.log('PASS outgoing Initiative: real renderer and serialization preserve +4, +4.16, -1 and zero through Roll20 chat/tracker, Foundry chat/tracker and TaleSpire packets. Transport APIs mocked.');
})().catch(e=>{console.error(e);process.exitCode=1;});
