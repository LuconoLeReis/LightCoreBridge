const assert = require('node:assert/strict');
const {mkdtempSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join, resolve} = require('node:path');
const {chromium} = require(process.env.WB20_PLAYWRIGHT || 'playwright');

const book = 'https://www.dndbeyond.com/sources/dnd/hgtmh1/';
const crafting = `<article class="p-article">
    <h2 id="ManufacturingDCandTime">Manufacturing</h2>
    <table>
      <tr><th>Tool</th><th>Ability</th><th>Item Types</th></tr>
      <tr><td>Smith's tools</td><td>Strength or Intelligence</td><td>Weapon</td></tr>
    </table>
    <h3 id="SimpleWeapons">Simple weapons</h3>
    <table><caption>Simple weapons</caption>
      <tr><th>Name</th><th>Material Cost</th><th>Tool</th><th>Time (hrs)</th></tr>
      <tr><td>Dagger</td><td>1 gp</td><td>Smith's tools</td><td>2</td></tr>
    </table>
    <h2 id="Weapons">Weapons</h2>
    <table>
      <tr><th>Name</th><th colspan="4">Metadata</th><th colspan="3">Component Details</th></tr>
      <tr><th></th><th>Type</th><th>Value (gp)</th><th>Rarity</th><th>Att</th><th>Type</th><th>Metatag</th><th>Component</th></tr>
      <tr><td>Test dagger</td><td>Dagger</td><td>100</td><td>U</td><td>Req</td><td>Beast</td><td>Test Wolf</td><td>2 fangs</td></tr>
    </table>
    <h3 id="GeneralMeals">General meals</h3>
    <table><caption>Novice Recipes DC 12</caption>
      <tr><th>Recipe</th><th>Ingredients</th></tr><tr><td>Test stew</td><td>Flesh</td></tr>
    </table>
    <table><caption>Test quirks</caption>
      <tr><th>d4</th><th>Result</th></tr><tr><td>1–4</td><td>Test effect</td></tr>
    </table>
</article>`;
const harvesting = `<article class="p-article"><h2 id="HarvestTables">Harvest Tables</h2><h3 id="Beast">Beast</h3>
    <table><tr><th>Component DC</th><th>Components</th></tr><tr><td>5</td><td>fang, flesh<sup>E</sup></td></tr></table></article>`;

(async () => {
    const extension = resolve(__dirname,'../build/chrome');
    const profile = mkdtempSync(join(tmpdir(),'lcb-heliana-test-'));
    const context = await chromium.launchPersistentContext(profile,{
        executablePath:process.env.WB20_EXTENSION_CHROME || chromium.executablePath(),headless:true,
        ignoreDefaultArgs:['--disable-extensions'],
        args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`]
    });
    try {
        let hasAccess = true;
        await context.route('**/*', route => {
            const url = route.request().url();
            if (url.startsWith('chrome-extension:')) return route.continue();
            if (url === book+'crafting' || url === book+'harvesting')
                return route.fulfill({contentType:'text/html; charset=utf-8',body:!hasAccess?'<main>Access required</main>':
                    url.endsWith('/crafting')?crafting:harvesting});
            return route.abort();
        });
        const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
        const extensionOrigin = 'chrome-extension://' + new URL(worker.url()).hostname;
        const bookTab = await context.newPage();
        await bookTab.goto(book+'crafting');
        const page = await context.newPage({viewport:{width:390,height:844}});
        page.setDefaultTimeout(7500);
        const errors = [];
        page.on('pageerror',error=>errors.push(error.message));
        await page.goto(extensionOrigin+'/heliana.html');
        const load = page.getByRole('button',{name:'Load book tables'});
        await load.click();
        await page.locator('#guided').waitFor({timeout:12000});
        await load.click();
        await page.waitForFunction(()=>!document.querySelector('#load-book').disabled);
        assert.match(await page.locator('#book-status').innerText(),/3 recipes and 2/);
        assert.equal(bookTab.isClosed(),false);
        const recipe = page.locator('#recipe-choice');
        await recipe.selectOption({label:'Test dagger · Uncommon'});
        assert.match(await page.locator('#recipe-plan').innerText(),/2 still needed/);
        const craft = page.locator('#guided-craft');
        await craft.getByLabel('Method').selectOption('forge');
        assert.match(await craft.innerText(),/DC 14, 2 work hours/);
        assert.match(await craft.innerText(),/DC 15, 20 work hours/);
        await craft.getByRole('button',{name:'Roll crafting checks'}).click();
        assert.match(await page.locator('#guided-craft-result').innerText(),/Confirm you have/);
        await craft.getByLabel(/We have the listed/).check();
        await craft.getByRole('button',{name:'Roll crafting checks'}).click();
        assert.match(await page.locator('#guided-craft-result').innerText(),/Manufacturing · d20/);
        await recipe.selectOption({label:'Test stew'});
        await page.getByRole('button',{name:'Add helper',exact:true}).click();
        await craft.getByLabel(/We have the listed/).check();
        await craft.getByRole('button',{name:'Roll crafting checks'}).click();
        assert.match(await page.locator('#guided-craft-result').innerText(),/Cooking helper: \+2/);

        await page.getByRole('button',{name:'I want to harvest a creature'}).click();
        const harvest = page.locator('#guided-harvest');
        await harvest.getByLabel('Creature type').selectOption('Beast');
        await harvest.getByLabel('Available component').selectOption({label:'fang · Component DC 5'});
        await harvest.getByRole('button',{name:'Add to harvest order'}).click();
        await harvest.getByRole('button',{name:'Add to harvest order'}).click();
        assert.match(await page.locator('#guided-parts').innerText(),/Cumulative DC 10/);
        await harvest.getByRole('button',{name:'Add helper',exact:true}).click();
        await harvest.getByLabel('Began within one minute of death').check();
        await harvest.getByLabel('Source creature or metatag (optional)').fill('Test Wolf');
        for (const modifier of await harvest.getByLabel('Ability modifier').all()) await modifier.selectOption('10');
        await harvest.getByRole('button',{name:'Roll harvesting checks'}).click();
        await harvest.getByRole('button',{name:'Keep recovered parts'}).click();
        assert.match(await page.locator('#guided-harvest-result').innerText(),/added to My parts/);

        await page.getByRole('button',{name:'I have parts'}).click();
        await page.locator('#stock-component').selectOption({label:'Frail essence'});
        await page.getByRole('button',{name:'Add to my parts'}).click();
        await page.getByRole('button',{name:'Find what I can make'}).click();
        await page.locator('#recipe-filter').selectOption('owned');
        await recipe.selectOption({label:'Test dagger · Uncommon'});
        assert.doesNotMatch(await page.locator('#recipe-plan').innerText(),/still needed/);
        await page.locator('#guided-reference > summary').click();
        await page.locator('#reference-table').selectOption({label:'crafting · Test quirks'});
        assert.equal(await page.locator('#roll-reference').isVisible(),true,JSON.stringify({
            errors,rows:await page.locator('#reference-rows').innerText(),
            open:await page.locator('#guided-reference').getAttribute('open')
        }));
        await page.getByRole('button',{name:'Roll on this table'}).click();
        assert.match(await page.locator('#reference-result').innerText(),/d4 [1-4]: Test effect/);
        await page.reload();
        await page.getByRole('button',{name:'I have parts'}).click();
        assert.match(await page.locator('#stock-lots').innerText(),/2 × fang/);
        hasAccess = false;
        await load.click();
        await page.waitForFunction(()=>!document.querySelector('#load-book').disabled);
        assert.match(await page.locator('#book-status').innerText(),/did not return/);
        assert.match(await page.locator('#stock-lots').innerText(),/2 × fang/);
        assert.deepEqual(errors,[]);
        console.log('PASS installed Heliana browser fixture: catalog reload, recipe-first, parts-first, checks, helpers, harvest, table rolls and local persistence');
    } finally {
        await context.close();
        rmSync(profile,{recursive:true,force:true});
    }
})().catch(error=>{ console.error(error); process.exitCode=1; });
