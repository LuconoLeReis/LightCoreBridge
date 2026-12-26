const guidedCatalogKey = 'lightcore-heliana-catalog-v1';
const guidedStockKey = 'lightcore-heliana-stock-v1';
const guidedCraft = byId('guided-craft');
const guidedHarvest = byId('guided-harvest');
const guidedAbilities = ['Strength','Dexterity','Constitution','Intelligence','Wisdom','Charisma'];
let guidedCatalog = null;
let guidedStock = [];
let guidedOrder = [];
let guidedLoot = [];

function guidedRead(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch (_) { return fallback; }
}

function guidedSaveStock(next) {
    localStorage.setItem(guidedStockKey, JSON.stringify(next));
    guidedStock = next;
    guidedRenderStock();
    guidedRefreshRecipes();
}

function guidedParts() {
    return [...guidedCatalog.parts, ...helianaEssences.slice(1).map((essence,index) => ({
        id:'essence:'+(index+1), name:essence.name+' essence', essence:index+1, dc:essence.componentDC
    }))];
}

function guidedChoose(panel) {
    for (const name of ['recipe','stock','harvest']) byId('guide-'+name).hidden = name !== panel;
    for (const button of document.querySelectorAll('.workbench-nav button'))
        button.setAttribute('aria-pressed', String(button.dataset.guide === panel));
    if (panel === 'recipe') guidedRefreshRecipes();
}

function guidedUseCatalog(catalog) {
    if (catalog?.version !== 1 || !catalog.parts?.length || !catalog.recipes?.length || !Array.isArray(catalog.tables)) return false;
    guidedCatalog = catalog;
    byId('guided').hidden = false;
    show('book-status', catalog.recipes.length+' recipes and '+catalog.parts.length+' creature-type component entries loaded.');
    options(byId('stock-component'), guidedParts().map(part=>[part.id, (part.type ? part.type+' · ' : '')+part.name]));
    const tags = [...new Set(catalog.recipes.flatMap(recipe=>recipe.requirements.map(requirement=>requirement.tag))
        .filter(tag=>tag && helianaKey(tag)))].sort((a,b)=>a.localeCompare(b));
    byId('heliana-metatags').replaceChildren(...tags.map(tag=>new Option(tag,tag)));
    options(byId('reference-table'), catalog.tables.map((table,index)=>[index, table.chapter+' · '+table.name]));
    guidedReference();
    guidedRenderStock();
    guidedHarvestControls();
    guidedChoose('recipe');
    return true;
}

async function guidedLoadBook() {
    const api = typeof browser !== 'undefined' ? browser : typeof chrome !== 'undefined' ? chrome : null;
    if (!api?.tabs) throw Error('Open this workbench from the LightCore extension to load your book.');
    const chapters = ['crafting','harvesting'].map(name => new URL(name,helianaBook).href);
    const isChapter = url => chapters.includes((url || '').split(/[?#]/)[0].replace(/\/$/,''));
    const tabs = await api.tabs.query({url:chapters.map(url=>url+'*')});
    const existing = tabs.find(tab=>tab.status === 'complete' && isChapter(tab.url));
    const tab = existing || await api.tabs.create({url:chapters[0],active:false});
    try {
        let loaded = await api.tabs.get(tab.id);
        for (let attempt = 0; loaded.status !== 'complete' && attempt < 40; attempt++) {
            await new Promise(resolve=>setTimeout(resolve,250));
            loaded = await api.tabs.get(tab.id);
        }
        if (loaded.status !== 'complete' || !isChapter(loaded.url))
            throw Error('D&D Beyond did not open the chapter. Sign in and check your book access, then try again.');
        const [result] = api.scripting
            ? await api.scripting.executeScript({target:{tabId:tab.id},files:['dist/heliana_catalog.js']})
            : await api.tabs.executeScript(tab.id,{file:'/dist/heliana_catalog.js'});
        const response = result?.result ?? result;
        if (!response?.catalog) throw Error(response?.error || 'Could not read the book tables.');
        if (!guidedUseCatalog(response.catalog)) throw Error('The book tables were not recognized.');
        localStorage.setItem(guidedCatalogKey,JSON.stringify(response.catalog));
    } finally {
        if (!existing) await api.tabs.remove(tab.id).catch(()=>{});
    }
}

byId('load-book').onclick = async () => {
    const button = byId('load-book');
    button.disabled = true;
    show('book-status','Reading the Harvesting and Crafting chapters…');
    try { await guidedLoadBook(); }
    catch (error) { show('book-status',error.message); }
    finally { button.disabled = false; }
};

for (const button of document.querySelectorAll('[data-guide]')) button.onclick = () => {
    if (button.closest('#guide-stock')) byId('recipe-filter').value = 'partial';
    guidedChoose(button.dataset.guide);
};

function guidedRenderStock() {
    const items = guidedStock.map((part,index) => {
        const line = element('div', '', {class:'list-line'});
        line.append(element('span', part.quantity+' × '+part.name+(part.type?' · '+part.type:'')+(part.origin?' · '+part.origin:'')));
        const remove = element('button','Remove',{type:'button','aria-label':'Remove '+part.name+' lot'});
        remove.onclick = () => guidedSaveStock(guidedStock.filter((_,at)=>at!==index));
        line.append(remove);
        return line;
    });
    byId('stock-lots').replaceChildren(...(items.length ? items : [element('p','Your parts list is empty.')]));
}

function guidedMergeStock(old, incoming) {
    const key = part => JSON.stringify([part.id,part.origin || '']);
    const grouped = new Map(old.map(part=>[key(part),{...part}]));
    for (const part of incoming) {
        const existing = grouped.get(key(part));
        if (existing) existing.quantity += part.quantity;
        else grouped.set(key(part),{...part});
    }
    return [...grouped.values()];
}

byId('add-stock').onclick = () => {
    const part = guidedParts().find(part=>part.id===byId('stock-component').value);
    const quantity = byId('stock-count').valueAsNumber;
    if (!part || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        show('stock-status','Choose a component and a quantity from 1 to 99.');
        return;
    }
    try {
        guidedSaveStock(guidedMergeStock(guidedStock,[{...part,quantity,origin:byId('stock-origin').value.trim()}]));
        show('stock-status','Added '+quantity+' × '+part.name+'.');
    } catch (error) { show('stock-status',error.message); }
};

function guidedMatch(recipe, mealEssence = 1) {
    const requirements = helianaMatchRecipe(recipe, guidedStock, byId('metatag-rule').checked);
    const essence = recipe.kind === 'meal' ? mealEssence : recipe.essence;
    if (essence) {
        const name = helianaEssences[essence].name+' essence';
        requirements.push({name,essence,quantity:1,missing:guidedStock.some(part=>part.essence===essence && part.quantity>0) ? 0 : 1});
    }
    return requirements;
}

function guidedRefreshRecipes() {
    if (!guidedCatalog) return;
    const picker = byId('recipe-choice');
    const prior = picker.value;
    const query = helianaKey(byId('recipe-search').value);
    const filter = byId('recipe-filter').value;
    const recipes = guidedCatalog.recipes.filter(recipe => {
        if (query && !helianaKey(recipe.name+' '+(recipe.base || '')).includes(query)) return false;
        if (filter === 'owned') {
            const checks = guidedMatch(recipe);
            return checks.length && checks.every(check=>!check.missing);
        }
        if (filter === 'partial') return guidedMatch(recipe).some(check=>check.quantity>check.missing);
        return filter === 'all' || filter === recipe.kind;
    }).sort((a,b)=>a.name.localeCompare(b.name));
    options(picker,[['',recipes.length?'Choose an item or meal':'No matching recipes'],
        ...recipes.map(recipe=>[recipe.id,recipe.name+(recipe.kind==='magic'?' · '+helianaEssences[recipe.essence].rarity:'')])]);
    picker.value = recipes.some(recipe=>recipe.id===prior) ? prior : '';
    guidedSelectRecipe();
}

for (const id of ['recipe-search','recipe-filter','metatag-rule'])
    byId(id).addEventListener(id==='recipe-search'?'input':'change',guidedRefreshRecipes);
byId('recipe-choice').onchange = guidedSelectRecipe;

function guidedRecipe() {
    return guidedCatalog?.recipes.find(recipe=>recipe.id===byId('recipe-choice').value);
}

function guidedMundaneBases(recipe) {
    if (recipe.kind === 'mundane') return [recipe];
    if (recipe.kind !== 'magic') return [];
    const base = helianaKey(recipe.base);
    const mundane = guidedCatalog.recipes.filter(item=>item.kind==='mundane');
    const exact = mundane.filter(item=>(' '+base+' ').includes(' '+helianaKey(item.name)+' ') && helianaKey(item.name).length > 2);
    if (exact.length) return exact;
    if (base === 'weapon' || base === 'weapon any') return mundane.filter(item=>/weapon|firearm/i.test(item.anchor));
    if (['armor','armour','armor any','armour any'].includes(base))
        return mundane.filter(item=>/armour/i.test(item.anchor));
    const category = ({potion:'Potion base',scroll:'Spell scroll base',rod:'Rod, staff, or wand',staff:'Rod, staff, or wand',
        wand:'Rod, staff, or wand',ammunition:'Ammunition (20)',ring:'Ring','wondrous item':'Wondrous item'})[base];
    if (!category) return [];
    const [dc,hours] = helianaManufacturing[category];
    const allowedTools = guidedCatalog.tools.filter(tool=>helianaKey(tool.types).includes(base)).map(tool=>tool.name).join(', ');
    return [{id:category,name:category,dc,hours,allowedTools,cost:({'Potion base':'2 gp','Spell scroll base':'3 gp'})[category]}];
}

function guidedSelectRecipe() {
    const recipe = guidedRecipe();
    guidedCraft.hidden = !recipe;
    if (!recipe) { byId('recipe-plan').replaceChildren(); return; }
    const same = guidedCraft.dataset.recipe === recipe.id;
    guidedCraft.dataset.recipe = recipe.id;
    const bases = guidedMundaneBases(recipe);
    const routes = recipe.kind==='magic' ? [['enchant','Enchant an existing item'],...(bases.length?[['forge','Forge from raw materials']]:[])] :
        recipe.kind==='meal' ? [['cook','Cook this meal']] : [['manufacture','Manufacture this item']];
    const setup = (name, choices) => {
        const select=field(guidedCraft,name);
        const value=select.value;
        options(select,choices);
        if (same && choices.some(([key])=>String(key)===value)) select.value=value;
    };
    setup('route',routes);
    setup('base',bases.map(item=>[item.id,item.name]));
    setup('essence',helianaEssences.flatMap((entry,index)=>
        recipe.kind==='meal' ? index>0&&index<5?[[index,entry.name+' · '+entry.rarity]]:[] :
            index===recipe.essence?[[index,entry.name||'No essence required']]:[]));
    if (!same) {
        byId('guided-crafters').replaceChildren();
        byId('kitchen-helpers').replaceChildren();
        field(guidedCraft,'difficult').checked = false;
        field(guidedCraft,'ready').checked = false;
        show('guided-craft-result');
    }
    guidedCraftSteps();
    if (!byId('guided-crafters').children.length) guidedAddCrafter();
}

function guidedCraftPlan() {
    const recipe = guidedRecipe();
    const method = field(guidedCraft,'route').value;
    const base = guidedMundaneBases(recipe).find(item=>item.id===field(guidedCraft,'base').value);
    const manufacture = ['manufacture','forge'].includes(method);
    const enchant = ['enchant','forge'].includes(method);
    const cook = method === 'cook';
    const essenceIndex = Number(field(guidedCraft,'essence').value);
    const essence = helianaEssences[essenceIndex];
    const flags = recipe.flags?.split(',').map(flag=>flag.trim()) || [];
    const timeIndex = flags.includes('C') ? 0 : flags.includes('Req') ? 2 : 1;
    const manufactureHours = manufacture ? base?.hours || 0 : 0;
    const enchantHours = enchant ? essence.hours[timeIndex] : 0;
    return {recipe,method,base,manufacture,enchant,cook,essenceIndex,
        dc:base?.dc + (field(guidedCraft,'difficult').checked ? 5 : 0),
        cookDC:recipe.dc === 25 ? Number(field(guidedCraft,'cookDC').value) : recipe.dc,
        enchantDC:essence.dc,hours:cook?1:Math.max(manufactureHours,enchantHours),manufactureHours,enchantHours};
}

function guidedCraftSteps() {
    const plan = guidedCraftPlan();
    const {recipe,base} = plan;
    const out = byId('recipe-plan');
    out.replaceChildren(element('h3',recipe.name));
    const checks=guidedMatch(recipe, plan.essenceIndex);
    if (checks.length) {
        const list = element('ul');
        for (const item of checks) {
            const name = item.quantity+' × '+(item.type?item.type+' ':'')+item.name+(item.tag?' ('+item.tag+')':'');
            const line = element('li',name+' · '+(item.review?'Confirm the choice with the GM':item.missing?item.missing+' still needed':'In my parts'));
            const available = guidedParts().filter(part=>item.essence ?
                item.essence===part.essence : helianaRequirementMatches({...part,origin:item.tag},item));
            if (item.missing && available.length) {
                const button = element('button','Find this part',{type:'button'});
                button.onclick = () => {
                    const choice = available[0];
                    if (choice.type) field(guidedHarvest,'type').value = choice.type;
                    if (choice.essence) field(guidedHarvest,'cr').value = helianaEssences[choice.essence].cr;
                    guidedHarvestControls();
                    byId('harvest-component').value = choice.id;
                    guidedChoose('harvest');
                    byId('harvest-component').focus();
                };
                line.append(' ',button);
            }
            list.append(line);
        }
        out.append(list);
    }
    out.append(element('a','Source recipe',{href:helianaBook+'crafting#'+encodeURIComponent(recipe.anchor),target:'_blank',rel:'noopener'}));
    const selector = field(guidedCraft,'tool');
    const prior = selector.value;
    const allowed=helianaKey(base?.allowedTools);
    const matches=guidedCatalog.tools.filter(tool=>allowed.includes(helianaKey(tool.name).split(' ')[0].replace(/s$/,'')));
    const tools=matches.length ? matches : guidedCatalog.tools;
    options(selector,tools.map(tool=>[tool.name,tool.name]));
    if (tools.some(tool=>tool.name===prior)) selector.value=prior;
    byId('guided-tool').hidden = !plan.manufacture;
    byId('guided-base').hidden = recipe.kind!=='magic' || !guidedMundaneBases(recipe).length;
    byId('guided-essence').hidden = recipe.kind==='mundane';
    byId('guided-cook-dc').hidden = !plan.cook || recipe.dc!==25;
    byId('hard-material').hidden = !plan.manufacture;
    byId('kitchen-helper').hidden = !plan.cook;
    byId('guided-add-crafter').hidden = plan.cook;
    if (plan.cook) [...byId('guided-crafters').children].slice(1).forEach(row=>row.remove());
    show('guided-steps',
        ...(plan.manufacture?['Manufacture '+(base?.name || recipe.name)+'. '+(base?.cost?'Raw materials: '+base.cost+'. ':'')+
            'DC '+plan.dc+', '+plan.manufactureHours+' work hours. '+(base?.allowedTools || 'Confirm tools with the GM')+'.']:[]),
        ...(plan.enchant?['Enchant '+(base?.name || recipe.base)+'. DC '+plan.enchantDC+', '+plan.enchantHours+' work hours. '+
            (helianaSkills[recipe.type] || 'Confirm the skill with the GM')+'.']:[]),
        ...(plan.method==='forge'?['Forge for '+plan.hours+' hours total and make both checks separately.']:[]),
        ...(plan.cook?['Cook for 1 hour with a heat source and cook’s utensils. Constitution check DC '+plan.cookDC+
            '. Allow 10 minutes to eat and finish within 1 hour after cooking. The meal lasts 8 hours.']:[]));
    if (plan.cook && recipe.dc===25)
        byId('guided-steps').append(element('p','The recipe table lists DC 25. The cooking overview lists DC 24 for four ingredients. Confirm the DC with your GM.'));
    guidedSyncCrafterControls();
}

guidedCraft.addEventListener('change',event=>{
    if (['route','tool','base','essence','cookDC','difficult'].includes(event.target.name)) {
        guidedCraftSteps();
        field(guidedCraft,'ready').checked=false;
        show('guided-craft-result');
    }
});

function guidedSelect(label, className, choices, value) {
    const wrapper = element('label', label);
    const select = element('select', '', {class: className});
    options(select, choices);
    if (value != null) select.value = value;
    wrapper.append(select);
    return wrapper;
}

function guidedRange(minimum, maximum) {
    return Array.from({length: maximum - minimum + 1}, (_, index) => {
        const value = minimum + index;
        return [value, value];
    });
}

function guidedCheck(title, abilities = guidedAbilities) {
    const box = element('fieldset', '', {class:'check-card'});
    const fields = element('div', '', {class:'fields'});
    fields.append(guidedSelect('Ability', 'ability', abilities.map(name => [name,name])),
        guidedSelect('Ability modifier', 'modifier', guidedRange(-5,15),0),
        guidedSelect('Proficiency bonus','proficiency',guidedRange(0,9),2),
        guidedSelect('Training','training',[[0,'None'],[1,'Proficient'],[2,'Expertise']],1),
        guidedSelect('Roll mode','roll-mode',[[0,'Normal'],[1,'Advantage'],[-1,'Disadvantage']],0));
    if (title==='Manufacturing') {
        const guidance = element('label','A proficient crafter is guiding this check');
        guidance.append(element('input','',{type:'checkbox',class:'craft-guidance'}));
        fields.append(guidance);
    }
    box.append(element('legend',title),fields);
    return box;
}

function guidedHelper(container) {
    const row = element('div','',{class:'fields'});
    row.append(guidedSelect('Proficiency bonus','proficiency',guidedRange(0,9),2),
        guidedSelect('Training','training',[[0,'None'],[1,'Proficient']],1));
    const remove = element('button','Remove helper',{type:'button'});
    remove.onclick = () => { row.remove(); guidedHelperLimits(); };
    row.append(remove);
    byId(container).append(row);
    guidedHelperLimits();
}

function guidedHelperLimits() {
    const limit = helianaSizes[field(guidedHarvest,'size').value]?.[1] ?? 0;
    const helpers = byId('guided-helpers');
    [...helpers.children].slice(limit).forEach(row=>row.remove());
    byId('guided-add-helper').disabled = helpers.children.length >= limit;
    byId('add-kitchen-helper').disabled = byId('kitchen-helpers').children.length >= 1;
}

function guidedSetAbilities(box, abilities) {
    const select = box.querySelector('.ability');
    const value = select.value;
    textOptions(select, abilities);
    if (abilities.includes(value)) select.value = value;
}

function guidedAddCrafter() {
    const row = element('div','',{class:'crafter'});
    const hours = element('label','Work hours');
    hours.append(element('input','',{type:'number',class:'work-hours',step:'any',min:'0.01'}));
    const remove = element('button','Remove crafter',{type:'button'});
    remove.onclick = () => { row.remove(); guidedSyncCrafterControls(); };
    const controls = element('div','',{class:'fields'});
    controls.append(hours,remove);
    const manufacture = guidedCheck('Manufacturing');
    const enchant = guidedCheck('Enchanting',['Intelligence','Wisdom','Charisma']);
    const cook = guidedCheck('Cooking',['Constitution']);
    manufacture.classList.add('manufacture');
    enchant.classList.add('enchant');
    cook.classList.add('cook');
    row.append(controls,manufacture,enchant,cook);
    byId('guided-crafters').append(row);
    guidedSyncCrafterControls();
}

function guidedSyncCrafterControls() {
    const plan = guidedCraftPlan();
    const rows = [...byId('guided-crafters').children];
    const tool = guidedCatalog.tools.find(entry=>entry.name === field(guidedCraft,'tool').value);
    const abilities = tool?.abilities ?? [];
    for (const row of rows) {
        row.firstElementChild.hidden = rows.length === 1;
        const manufacturing = row.querySelector('.manufacture');
        const enchanting = row.querySelector('.enchant');
        manufacturing.hidden = !plan.manufacture;
        enchanting.hidden = !plan.enchant;
        row.querySelector('.cook').hidden = !plan.cook;
        guidedSetAbilities(manufacturing,abilities.length ? abilities : guidedAbilities);
        guidedSetAbilities(enchanting, plan.method === 'forge' && abilities.length ? abilities : ['Intelligence','Wisdom','Charisma']);
    }
}

function guidedDie(sides) {
    const sample = new Uint32Array(1);
    const bound = Math.floor(2 ** 32 / sides) * sides;
    do { crypto.getRandomValues(sample); } while (sample[0] >= bound);
    return sample[0] % sides + 1;
}

function guidedRoll(box, forcedDisadvantage = false) {
    const read = name => Number(box.querySelector('.'+name).value);
    const training = read('training');
    const modifier = read('modifier') + training * read('proficiency');
    const selectedMode = read('roll-mode');
    const mode = forcedDisadvantage ? (selectedMode > 0 ? 0 : -1) : selectedMode;
    const first = guidedDie(20);
    const second = mode ? guidedDie(20) : null;
    const kept = !mode ? first : mode > 0 ? Math.max(first,second) : Math.min(first,second);
    return {total: kept + modifier,
        text: (mode ? 'd20s '+first+' and '+second+', kept '+kept : 'd20 '+kept) +
            ' '+(modifier < 0 ? '− '+Math.abs(modifier) : '+ '+modifier)+' = '+(kept+modifier)};
}

function guidedHelpers(container) {
    return [...byId(container).children].map(row=>({
        proficiency:Number(row.querySelector('.proficiency').value),
        trained:row.querySelector('.training').value === '1'
    }));
}

function guidedResultLine(label, dc, total, kind, essence) {
    const result = helianaQuirks(total,dc,kind,essence);
    const outcome = result.destroyed ? 'Materials ruined' :
        (result.flaws ? result.flaws+' '+(result.flaws===1?'flaw':'flaws') : 'No flaws')+
        (result.boons ? ', '+result.boons+' '+(result.boons===1?'boon':'boons') : '');
    return {result, text:label+' '+total+' vs. DC '+dc+'. '+outcome+'.'};
}

resolve(guidedCraft,'guided-craft-result',()=>{
    const plan = guidedCraftPlan();
    if (!field(guidedCraft,'ready').checked) throw Error('Confirm you have the materials and tools and have completed the work time.');
    const rows = [...byId('guided-crafters').children];
    const hours = rows.length === 1 ? [plan.hours] : rows.map(row=>row.querySelector('.work-hours').valueAsNumber);
    if (!(plan.hours>0) || hours.some(value=>!Number.isFinite(value)||value<=0) ||
        Math.abs(hours.reduce((sum,value)=>sum+value,0)-plan.hours)>0.001)
        throw Error('The crafters’ work hours must add up to '+plan.hours+'.');
    const lines = [];
    const outcomes = [];
    for (const [stage,dc,active] of [['manufacture',plan.dc,plan.manufacture],
        ['enchant',plan.enchantDC,plan.enchant],['cook',plan.cookDC,plan.cook]]) {
        if (!active) continue;
        const label = {manufacture:'Manufacturing',enchant:'Enchanting',cook:'Cooking'}[stage];
        const rolls = rows.map(row=>{
            const check = row.querySelector('.'+stage);
            return guidedRoll(check,stage==='manufacture' && check.querySelector('.training').value==='0' &&
                !check.querySelector('.craft-guidance').checked);
        });
        const help = stage==='cook' ? guidedHelpers('kitchen-helpers').reduce((sum,helper)=>
            sum+helianaHelperBonus(helper.proficiency,helper.trained),0) : 0;
        const total = helianaWeightedCheck(rolls.map((roll,index)=>({hours:hours[index],total:roll.total}))) + help;
        rolls.forEach((roll,index)=>lines.push(label+' · '+(rows.length===1?'':'Crafter '+(index+1)+', '+hours[index]+' hours · ')+roll.text));
        if (help) lines.push('Cooking helper: +'+help);
        const outcome = guidedResultLine(label,dc,total,stage,plan.essenceIndex);
        lines.push(outcome.text);
        outcomes.push(outcome.result);
        if (outcome.result.destroyed) break;
    }
    show('guided-craft-result',...lines);
    if (outcomes.some(outcome=>outcome.boons||outcome.flaws)) {
        const button = element('button','Choose a flaw or boon table',{type:'button'});
        button.onclick = () => {
            byId('guided-reference').open = true;
            byId('reference-table').focus();
        };
        byId('guided-craft-result').append(button);
    }
});

function guidedHarvestControls() {
    const type = field(guidedHarvest,'type').value;
    const size = field(guidedHarvest,'size').value;
    const [minutes,helperCount] = helianaSizes[size];
    const essence = helianaHarvestEssence(Number(field(guidedHarvest,'cr').value));
    const possibles = guidedParts().filter(part=>part.type===type || (essence && part.essence===helianaEssences.indexOf(essence)));
    const select = byId('harvest-component');
    const prior = select.value;
    options(select,possibles.map(part=>[part.id,part.name+' · Component DC '+part.dc]));
    if (possibles.some(part=>part.id===prior)) select.value=prior;
    guidedOrder = guidedOrder.filter(part=>possibles.some(choice=>choice.id===part.id));
    guidedRenderOrder();
    byId('guided-ritual').hidden = !helianaRitualTypes.includes(type);
    if (byId('guided-ritual').hidden) field(guidedHarvest,'ritual').checked = false;
    const ritual = field(guidedHarvest,'ritual').checked;
    show('guided-harvest-guide',minutes+' minutes of work · Up to '+helperCount+' helpers · '+helianaSkills[type]+' for both checks.',
        ritual?'Carving uses your spellcasting ability for the ritual.':'Assessment uses Intelligence. Carving uses Dexterity.');
    guidedSetAbilities(byId('guided-carving'),ritual?['Intelligence','Wisdom','Charisma']:['Dexterity']);
    guidedHelperLimits();
}

function guidedRenderOrder() {
    const list = helianaHarvestThresholds(guidedOrder).map((part,index)=>{
        const line = element('div','',{class:'list-line'});
        line.append(element('span',(index+1)+'. '+part.name+' · Cumulative DC '+part.harvestDC));
        const move = (label,offset) => {
            const button = element('button',label,{type:'button'});
            button.disabled = !guidedOrder[index+offset];
            button.onclick = ()=>{
                const other = guidedOrder[index+offset];
                guidedOrder[index+offset]=guidedOrder[index];
                guidedOrder[index]=other;
                guidedRenderOrder();
            };
            return button;
        };
        const remove = element('button','Remove',{type:'button'});
        remove.onclick = ()=>{ guidedOrder.splice(index,1); guidedRenderOrder(); };
        line.append(move('Move earlier',-1),move('Move later',1),remove);
        return line;
    });
    byId('guided-parts').replaceChildren(...list);
}

byId('guided-add-part').onclick = () => {
    const part = guidedParts().find(entry=>entry.id===byId('harvest-component').value);
    if (!part) return;
    guidedOrder.push(part);
    guidedRenderOrder();
};

byId('guided-add-crafter').onclick = guidedAddCrafter;
byId('guided-add-helper').onclick = () => guidedHelper('guided-helpers');
byId('add-kitchen-helper').onclick = () => guidedHelper('kitchen-helpers');

resolve(guidedHarvest,'guided-harvest-result',()=>{
    guidedLoot = [];
    byId('save-loot').hidden = true;
    if (!guidedOrder.length) throw Error('Add the parts in the order you will harvest them.');
    if (!field(guidedHarvest,'started').checked || !field(guidedHarvest,'uninterrupted').checked)
        throw Error('The components degrade if harvesting starts after one minute or is interrupted.');
    const solo = field(guidedHarvest,'solo').checked;
    const assessment = guidedRoll(byId('guided-assessment'),solo);
    const carving = guidedRoll(byId('guided-carving'),solo);
    const result = helianaResolveHarvest({units:guidedOrder,assessment:assessment.total,carving:carving.total,
        helpers:guidedHelpers('guided-helpers'),size:field(guidedHarvest,'size').value,seconds:60,uninterrupted:true});
    show('guided-harvest-result','Assessment: '+assessment.text,'Carving: '+carving.text,
        'Harvest total with helpers: '+result.total,
        ...result.outcomes.map(part=>part.name+' · DC '+part.harvestDC+' · '+part.outcome));
    guidedLoot = guidedOrder.flatMap((part,index)=>result.outcomes[index].outcome==='Recovered' ?
        [{...part,quantity:1,origin:byId('harvest-origin').value.trim()}] : []);
    byId('save-loot').hidden = !guidedLoot.length;
});

byId('save-loot').onclick = () => {
    if (!guidedLoot.length) return;
    try {
        guidedSaveStock(guidedMergeStock(guidedStock,guidedLoot));
        guidedLoot = [];
        byId('save-loot').hidden = true;
        byId('guided-harvest-result').append(element('p','Recovered components added to My parts.'));
    } catch (error) { byId('guided-harvest-result').append(element('p',error.message)); }
};

function guidedReference() {
    const table = guidedCatalog.tables[Number(byId('reference-table').value)];
    show('reference-result');
    if (!table) return;
    const grid = element('table');
    const body = element('tbody');
    table.rows.forEach((cells,index)=>{
        const row = element('tr');
        for (const value of cells) row.append(element(index?'td':'th',value));
        body.append(row);
    });
    grid.append(body);
    byId('reference-rows').replaceChildren(grid);
    const sides = Number(table.rows[0]?.[0]?.match(/^d(4|6|8|10|12|20|100)$/i)?.[1]);
    const entries = table.rows.slice(1).flatMap(([range,...cells])=>{
        const match = range.match(/^(\d+)(?:\s*[-\u2013\u2014]\s*(\d+))?$/);
        return match ? [{from:Number(match[1]),to:Number(match[2]||match[1]),text:cells.join(' · ')}] : [];
    });
    const button = byId('roll-reference');
    button.hidden = !sides || !Array.from({length:sides},(_,index)=>index+1)
        .every(value=>entries.filter(row=>value>=row.from && value<=row.to).length===1);
    button.onclick = () => {
        const value = guidedDie(sides);
        const match = entries.find(row=>value>=row.from && value<=row.to);
        if (match) show('reference-result','d'+sides+' '+value+': '+match.text);
    };
}

byId('reference-table').onchange = guidedReference;
textOptions(field(guidedHarvest,'type'),Object.keys(helianaSkills));
textOptions(field(guidedHarvest,'size'),Object.keys(helianaSizes));
field(guidedHarvest,'size').value = 'Medium';
options(field(guidedHarvest,'cr'),[[0,'0'],[.125,'1/8'],[.25,'1/4'],[.5,'1/2'],...guidedRange(1,30)]);
byId('guided-assessment').append(guidedCheck('Assessment',['Intelligence']));
byId('guided-carving').append(guidedCheck('Carving',['Dexterity']));
guidedHarvest.addEventListener('change',event=>{
    if (['type','size','cr','ritual'].includes(event.target.name)) guidedHarvestControls();
});
guidedStock = guidedRead(guidedStockKey,[]);
if (!Array.isArray(guidedStock)) guidedStock = [];
guidedUseCatalog(guidedRead(guidedCatalogKey,null));
