const assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');
const {resolve} = require('node:path');
const {chromium} = require(process.env.WB20_PLAYWRIGHT || 'playwright');

(async () => {
    const browser = await chromium.launch({channel:'chrome',headless:true});
    try {
        const page = await browser.newPage({viewport:{width:390,height:844}});
        const errors = [];
        page.on('pageerror', error => errors.push(String(error)));
        await page.goto(pathToFileURL(resolve(__dirname,'../build/chrome/heliana.html')).href);
        await page.locator('#manual-workbench > summary').click();
        const harvest = page.locator('#harvest');
        const craft = page.locator('#craft');
        await harvest.getByLabel('Creature type').selectOption('Dragon');
        await harvest.getByLabel('Challenge rating').selectOption('7');
        await harvest.getByRole('button',{name:'Add essence'}).click();
        await harvest.getByLabel('Component',{exact:true}).first().fill('Fang');
        await harvest.getByLabel('Component DC').first().fill('5');
        await harvest.getByLabel('Assessment total').fill('17');
        await harvest.getByLabel('Carving total').fill('16');
        await harvest.getByLabel('Seconds after death when harvesting began').fill('30');
        await harvest.getByRole('button',{name:'Resolve harvest'}).click();
        assert.match(await page.locator('#harvest-result').innerText(),/Robust essence \(cumulative DC 35\): Started, unfinished/);

        await craft.getByLabel('Method').selectOption('forge');
        await craft.getByLabel('Item or recipe',{exact:true}).fill('Test item');
        await craft.getByLabel('Essence').selectOption('2');
        await craft.locator('#manufacturers').getByLabel('Work hours').fill('2');
        await craft.locator('#manufacturers').getByLabel('Check total').fill('18');
        await craft.locator('#enchanters').getByLabel('Work hours').fill('20');
        await craft.locator('#enchanters').getByLabel('Check total').fill('32');
        await craft.getByRole('button',{name:'Resolve crafting checks'}).click();
        assert.match(await page.locator('#craft-result').innerText(),/Enchanting: 32 against DC 18 .*2 boons/);
        await craft.getByRole('button',{name:'Save draft on this browser'}).click();
        await page.reload();
        await page.locator('#manual-workbench > summary').click();
        await craft.getByLabel('Saved draft').selectOption('Test item');
        await craft.getByRole('button',{name:'Open draft'}).click();
        assert.equal(await craft.getByLabel('Method').inputValue(),'forge');
        assert.equal(await craft.locator('#enchanters').getByLabel('Check total').inputValue(),'32');
        await craft.getByLabel('Method').selectOption('cook');
        await craft.getByLabel('Ingredients').selectOption('4');
        await craft.getByLabel('Cook’s check total').fill('11');
        await craft.getByRole('button',{name:'Resolve crafting checks'}).click();
        assert.match(await page.locator('#craft-result').innerText(),/Cooking: 11 against DC 24 .*4 flaws/);
        assert.deepEqual(errors,[]);
        console.log('PASS packaged Heliana workshop harvest, forge, draft and cooking');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
