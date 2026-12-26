const helianaBook = 'https://www.dndbeyond.com/sources/dnd/hgtmh1/';
const helianaRarityCode = Object.freeze({C: 0, U: 1, R: 2, V: 3, L: 4, A: 5});

function helianaText(node) {
    return (node?.textContent || '').replace(/\s+/g, ' ').trim();
}

function helianaCell(cell) {
    const copy = cell.cloneNode(true);
    copy.querySelectorAll('sup').forEach(note => note.remove());
    return helianaText(copy);
}

function helianaKey(text) {
    return String(text || '').normalize('NFKC').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function helianaInteger(text) {
    return /^\d+$/.test(text) ? Number(text) : null;
}

function helianaPositiveNumber(text) {
    return /^\d+(?:\.\d+)?$/.test(text) && Number(text) > 0 ? Number(text) : null;
}

function helianaChapterTables(doc, chapter) {
    const article = doc.querySelector('article.p-article') || doc.querySelector('article');
    const expected = chapter === 'crafting' ? 'Crafting' : 'HarvestTables';
    if (!article || !article.querySelector(chapter === 'crafting' ? '#ManufacturingDCandTime' : '#HarvestTables'))
        throw Error(`D&D Beyond did not return the ${chapter} chapter. Sign in with an account that can read the book and try again.`);
    let section = expected;
    let sectionName = expected;
    return [...article.querySelectorAll('h2,h3,h4,table')].flatMap(node => {
        if (!node.matches('table')) {
            if (node.id && !node.closest('table')) {
                section = node.id;
                sectionName = helianaText(node) || section;
            }
            return [];
        }
        const heading = node.caption || node.querySelector('h4,h5');
        return [{name: helianaText(heading) || sectionName, section, anchor: heading?.id || heading?.querySelector('[id]')?.id || section,
            rows: [...node.rows].map(row => [...row.cells].map(helianaCell)),
            originalRows: [...node.rows].map(row => [...row.cells].map(helianaText))}];
    });
}

function helianaSplitList(text) {
    return text.split(/,(?![^()]*\))/).map(part => part.trim()).filter(Boolean);
}

function helianaReadComponent(text) {
    const count = text.match(/^(\d+)\s+(.+)/) || text.match(/^(.+?)\s*\([x×]\s*(\d+)\)$/i);
    const leading = count && /^\d+$/.test(count[1]);
    let name = count ? (leading ? count[2] : count[1]) : text;
    name = name.replace(/\s*[*†‡]+\s*$/, '').trim();
    return {name, quantity: count ? Number(leading ? count[1] : count[2]) : 1};
}

function helianaParseCatalog(craftingDocument, harvestingDocument) {
    const crafting = helianaChapterTables(craftingDocument, 'crafting');
    const harvesting = helianaChapterTables(harvestingDocument, 'harvesting');
    const abilities = ['Strength','Dexterity','Constitution','Intelligence','Wisdom','Charisma'];
    const tools = crafting.find(table => table.rows[0]?.join('|') === 'Tool|Ability|Item Types')?.rows.slice(1)
        .filter(cells => cells.length === 3).map(([name, ability, types]) => {
            const words = helianaKey(ability).split(' ');
            return {name, abilities:abilities.filter(value=>words.includes(value.toLowerCase()) ||
                words.includes(value.slice(0,3).toLowerCase())), types};
        }) || [];
    const parts = [];
    for (const table of harvesting) {
        const type = Object.keys(helianaSkills).find(kind => helianaKey(table.section) === helianaKey(kind) ||
            helianaKey(table.name) === helianaKey(kind + ' Harvest'));
        if (!type || table.rows[0]?.join('|') !== 'Component DC|Components') continue;
        for (const [dcText, list] of table.originalRows.slice(1)) {
            const dc = helianaInteger(dcText);
            if (!dc || !list) continue;
            for (const raw of helianaSplitList(list)) {
                const edible = /\sE\+?\s*[*†‡]*$/.test(raw) || /[a-z]E\+?\s*[*†‡]*$/.test(raw);
                const name = raw.replace(/\s*E\+?\s*[*†‡]*$/, '').replace(/\s*[*†‡]+$/, '').trim();
                if (!name) continue;
                parts.push({id: `${type}:${helianaKey(name)}:${dc}`, name, type, dc, edible, safer: /E\+/.test(raw),
                    details: raw !== name ? raw : '', anchor: table.anchor});
            }
        }
    }
    const distinctParts = [...new Map(parts.map(part => [part.id, part])).values()];
    const recipes = [];
    for (const table of crafting) {
        const header = table.rows[0] || [];
        const id = (kind, name, row) => `${kind}:${table.anchor}:${row}:${helianaKey(name)}`;
        if (header.join('|') === 'Name|Metadata|Component Details') {
            table.rows.slice(2).forEach(([name, base, value, rarity, flags, type, tag, component], row) => {
                if (!name || !base || !Object.hasOwn(helianaRarityCode, rarity) || !component) return;
                const essence = helianaRarityCode[rarity];
                const requirements = component.split(/\s*;\s*/).map(helianaReadComponent)
                    .map(part => ({...part, type, tag, review: /\bor\b|\/|[+]/i.test(part.name) || !Object.hasOwn(helianaSkills, type)}));
                recipes.push({id: id('magic', name, row), name, kind:'magic', base, value, essence, flags, type, tag, requirements, anchor:table.anchor});
            });
        } else if (header.includes('Material Cost') && header.includes('Tool') && header.includes('Time (hrs)')) {
            const defaultDC = /simple/i.test(table.name) ? 14 : /martial/i.test(table.name) ? 17 : /firearm/i.test(table.name) ? 19 : null;
            table.rows.slice(1).forEach((cells, row) => {
                const [name, cost, allowedTools] = cells;
                const hours = helianaPositiveNumber(cells[header.indexOf('Time (hrs)')] || '');
                const dc = helianaInteger(cells[header.indexOf('DC')] || '') || defaultDC;
                if (name && dc && hours && allowedTools)
                    recipes.push({id:id('mundane',name,row), name, kind:'mundane', cost, allowedTools, dc, hours, requirements:[], anchor:table.anchor});
            });
        } else if (header.includes('Boss Ingredients') && header.includes('Recipe')) {
            table.rows.slice(1).forEach(([name, dcText, role, boss, ...other], row) => {
                const dc = helianaInteger(dcText);
                if (!name || !dc || !boss) return;
                const source = boss.match(/(Aberration|Beast|Celestial|Construct|Dragon|Elemental|Fey|Fiend|Giant|Humanoid|Monstrosity|Ooze|Plant|Undead)\s*\(([^)]+)\)/i);
                const bossName = source ? boss.replace(source[0], '').replace(/\s+/g,' ').trim() : boss;
                recipes.push({id:id('meal',name,row), name, kind:'meal', dc, anchor:table.anchor,
                    requirements:[{name:bossName, label:role, type:source?.[1], tag:source?.[2], quantity:1}, ...other.filter(Boolean).map(name=>({name,quantity:1,edible:true}))]});
            });
        } else if (header[0] === 'Recipe' && /^\w+ Recipes/i.test(table.name)) {
            const dc = Number(table.name.match(/\bDC\s*(\d+)/i)?.[1]);
            if (!dc) continue;
            table.rows.slice(1).forEach(([name, ...ingredients], row) => {
                const requirements = ingredients.filter(Boolean).flatMap(helianaSplitList)
                    .map(name=>({name,quantity:1,edible:true,review:/\bor\b|\//i.test(name)}));
                if (name && requirements.length) recipes.push({id:id('meal',name,row),name,kind:'meal',dc,requirements,anchor:table.anchor});
            });
        }
    }
    if (!distinctParts.length || !recipes.some(recipe => recipe.kind === 'magic') || !tools.length)
        throw Error('The book opened, but its supply and recipe tables were not recognized. The previously loaded catalog was kept.');
    return {version:1, parts:distinctParts, recipes, tools,
        tables:[...crafting.map(table=>({...table,chapter:'crafting'})), ...harvesting.map(table=>({...table,chapter:'harvesting'}))]
            .map(({originalRows,...table})=>table)};
}

function helianaRequirementMatches(part, requirement, enforceMetatag = false) {
    // Match exact component identities first. Food recipes may use a listed edible substitution.
    if (requirement.review || (requirement.type && helianaKey(part.type) !== helianaKey(requirement.type))) return false;
    if ((enforceMetatag || requirement.label) && requirement.tag && helianaKey(part.origin) !== helianaKey(requirement.tag)) return false;
    const wanted = helianaKey(requirement.name);
    const actual = helianaKey(part.name);
    if (!wanted || !actual) return false;
    if (!requirement.edible) return actual === wanted ||
        [actual+'s',actual+'es',actual.replace(/y$/,'ies')].includes(wanted);
    return part.edible && (actual === wanted || (part.foodAs || []).some(name=>helianaKey(name) === wanted));
}

function helianaMatchRecipe(recipe, stock, enforceMetatag = false) {
    const available = stock.map(part => Math.max(0, Number(part.quantity) || 0));
    const entries = recipe.requirements.map((requirement, index) => ({
        index, requirement, options: stock.map((part, index) => helianaRequirementMatches(part, requirement, enforceMetatag) ? index : -1).filter(index=>index>=0)
    })).sort((a,b)=>a.options.length-b.options.length);
    const result = [];
    for (const {index, requirement, options} of entries) {
        let missing = requirement.quantity;
        for (const lot of options) {
            const used = Math.min(missing,available[lot]);
            missing -= used;
            available[lot] -= used;
        }
        result[index] = {...requirement, missing};
    }
    return result;
}

if (typeof module !== 'undefined') module.exports = {helianaParseCatalog, helianaMatchRecipe};
