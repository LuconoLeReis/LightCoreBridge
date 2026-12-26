// Isolated rendered UI; does not connect to Roll20 or change a live character.
const {chromium}=require(process.env.WB20_PLAYWRIGHT || 'playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'src/dndbeyond/content-scripts/character.js'),'utf8');
function fn(name){
    const start=source.search(new RegExp('^(?:async )?function '+name+'\\(','m'));
    assert.ok(start>=0,name);
    const end=source.slice(start+1).search(/^(?:(?:async )?function |const |let |var |class )/m);
    return source.slice(start,end<0?undefined:start+1+end);
}
(async()=>{
    const browser=await chromium.launch({channel:'chrome',headless:true});
    try {
        const page=await browser.newPage();
        await page.setContent('<div class="beyond20-hotkeys-list"><ul></ul></div><div id="prompt"></div>');
        await page.addStyleTag({path:path.join(root,'src/extension/beyond20.css')});
        await page.addScriptTag({path:path.join(root,'libs/jquery-3.4.1.min.js')});
        await page.addScriptTag({content:`
            var state={inCombat:true,localTurnNumber:2,action:0,bonusAction:1,reaction:0,movement:15,
                currentRoll20Turn:{tokenId:'enemy',tokenName:'Zombie'},selectedTargetKey:'enemy',
                knownTargets:[{tokenId:'enemy',name:'Zombie',initiative:'13'},
                    {tokenId:'self',name:'Hero',initiative:'10.17'}]};
            var saved={'waybeyond20-roll20-token-id':'old','waybeyond20-roll20-token-ids':['old','other']};
            var writes=[],notices=[],refreshes=0,destinations=[],notifications=[];
            var settings={'vtt-tab':{id:123,title:'Test world only',vtt:'fvtt'}};
            async function mergeSettings(patch,done){destinations.push(patch);done({...settings,...patch});}
            function updateSettings(value){settings=value;}
            function wayBeyond20SendRuntimeMessage(message){notifications.push(message);return Promise.resolve({ok:true});}
            var key_modifiers={super_disadvantage:false,super_advantage:true};
            var character={_name:'Hero',getSetting:(key,fallback)=>saved[key]??fallback,
                mergeCharacterSettings(data,callback){writes.push(data);Object.assign(saved,data);callback();}};
            function wayBeyond20GetTurnTrackerState(){return state;}
            function wayBeyond20ScheduleActiveEffectBadgeRefresh(){refreshes++;}
            function wayBeyond20OpenCombatWindow(){throw Error('Must not change combat');}
            var openedPages=[];
            function alertSettings(page){openedPages.push(page);}
            var alertify={message:text=>notices.push(text),warning:text=>notices.push(text)};
            var dndbeyondDiceRoller={_prompter:{prompt:(title,html,yes,no)=>new Promise(resolve=>{
                const host=document.getElementById('prompt');host.innerHTML='<h2>'+title+'</h2>'+html;
                for(const [text,ok] of [[yes,true],[no,false]]){
                    const button=document.createElement('button');button.textContent=text;
                    button.onclick=()=>{const result=ok?$(host.querySelector('form')):null;host.replaceChildren();resolve(result);};
                    host.append(button);
                }
            })}};
            ${fn('wayBeyond20ChooseRoll20Token')}
            ${fn('wayBeyond20BuildSheetDestination')}
            ${fn('wayBeyond20InjectCombatMenuAction')}
            wayBeyond20InjectCombatMenuAction();wayBeyond20InjectCombatMenuAction();
        `});
        const link=page.getByRole('button',{name:'Link My Token',exact:true});
        assert.equal(await link.count(),1);
        const destination=page.getByRole('combobox',{name:'Send rolls to'});
        assert.equal(await destination.inputValue(),'specific');
        assert.equal(await destination.locator('option:checked').innerText(),'Test world only (current)');
        await destination.selectOption('dndbeyond');
        await page.waitForFunction(()=>notifications.length===1);
        assert.deepEqual(await page.evaluate(()=>destinations),[{'vtt-tab':{id:0,title:null,vtt:'dndbeyond'}}]);
        await destination.selectOption('roll20');
        await page.waitForFunction(()=>notifications.length===2);
        assert.deepEqual(await page.evaluate(()=>settings['vtt-tab']),{id:0,title:null,vtt:'roll20'});
        const buttons=page.locator('.wb20-hotkeys-grid > button');
        assert.deepEqual(await buttons.allTextContents(),['Link My Token','Combat Window','Workbench','Use Super Disadvantage','Use Super Advantage']);
        assert.equal(await buttons.nth(4).getAttribute('aria-pressed'),'true');
        await page.getByRole('button',{name:'Workbench',exact:true}).press('Enter');
        assert.deepEqual(await page.evaluate(()=>openedPages),['heliana.html']);
        const sizes=await buttons.evaluateAll(nodes=>nodes.map(node=>[node.offsetWidth,node.offsetHeight]));
        assert.ok(sizes[0][0]>0 && sizes[0][1]>0);
        for(const size of [sizes[1],sizes[3],sizes[4]])assert.deepEqual(size,sizes[0]);
        assert.ok(sizes[2][0]>sizes[0][0],'Workbench spans the menu');
        for(const [surface,ink] of [['rgb(20, 24, 28)','rgb(245, 245, 245)'],['rgb(252, 251, 250)','rgb(25, 25, 25)']]){
            await page.locator('.beyond20-hotkeys-list').evaluate((node,[surface,ink])=>{
                node.style.setProperty('--wb20-header-surface',surface);
                node.style.setProperty('--wb20-header-ink',ink);
            },[surface,ink]);
            assert.equal(await buttons.first().evaluate(node=>getComputedStyle(node).color),ink);
            const rest=await buttons.first().evaluate(node=>getComputedStyle(node).backgroundColor);
            assert.equal(rest,surface);
            await buttons.first().hover();
            assert.notEqual(await buttons.first().evaluate(node=>getComputedStyle(node).backgroundColor),rest);
            await page.mouse.move(1,1);
        }
        const original=await page.evaluate(()=>JSON.stringify(state));
        await link.click();
        assert.equal(await page.getByLabel('My Roll20 token').inputValue(),'self','unique name preselected when old link is missing');
        await page.getByRole('button',{name:'Cancel',exact:true}).click();
        assert.equal(await page.evaluate(()=>writes.length),0);
        await link.press('Enter');
        await page.getByRole('button',{name:'Link token',exact:true}).click();
        assert.deepEqual(await page.evaluate(()=>saved),{'waybeyond20-roll20-token-id':'self','waybeyond20-roll20-token-ids':['self']});
        assert.equal(await page.evaluate(()=>JSON.stringify(state)),original);
        assert.equal(await page.evaluate(()=>refreshes),1);
        // Reopen with an exact persisted ID; duplicate names remain distinguishable.
        await page.evaluate(()=>state.knownTargets.push({tokenId:'self2',name:'Hero',initiative:'8'}));
        await link.click();
        assert.equal(await page.getByLabel('My Roll20 token').inputValue(),'self');
        assert.match(await page.getByLabel('My Roll20 token').textContent(),/Hero · Initiative 10.17 · self/);
        await page.getByLabel('My Roll20 token').selectOption('self2');
        await page.evaluate(()=>state.knownTargets=state.knownTargets.filter(t=>t.tokenId!=='self2'));
        await page.getByRole('button',{name:'Link token',exact:true}).click();
        assert.equal(await page.evaluate(()=>writes.length),1,'removed token is not linked');
        assert.match(await page.evaluate(()=>notices.at(-1)),/no longer in the turn order/);
        await link.click();
        await page.evaluate(()=>character={_name:'Different character'});
        await page.getByRole('button',{name:'Link token',exact:true}).click();
        assert.equal(await page.evaluate(()=>writes.length),1,'navigation does not bind the old character');
        await page.evaluate(()=>state.knownTargets=[]);
        await link.click();
        assert.match(await page.evaluate(()=>notices.at(-1)),/turn order first/);
        console.log('PASS token link: menu deduplication, keyboard, default and persisted ID, Cancel, exact single-token replacement, unchanged battle/counters/target, duplicates, removed-token and owner guards. Fixture only.');
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
