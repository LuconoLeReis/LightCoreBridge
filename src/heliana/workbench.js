/* global helianaSkills, helianaSizes, helianaEssences, helianaManufacturing, helianaRitualTypes,
          helianaResolveHarvest, helianaHarvestEssence, helianaHelperBonus, helianaQuirks, helianaWeightedCheck */
const byId = id => document.getElementById(id);
const harvest = byId('harvest');
const craft = byId('craft');
const draftKey = 'lightcore-heliana-drafts-v1';

function field(form, name) {
    return form.elements.namedItem(name);
}

function options(select, items) {
    select.replaceChildren(...items.map(([value, label]) => new Option(label, value)));
}

function textOptions(select, names) {
    options(select, names.map(name => [name, name]));
}

function element(tag, text, attributes = {}) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
}

function row(container, specs, values = []) {
    const rowNode = element('div', '', {class: 'row'});
    for (const [index, [label, type, min]] of specs.entries()) {
        const input = element('input', '', {type});
        if (type === 'checkbox') input.checked = Boolean(values[index]);
        else if (values[index] != null) input.value = values[index];
        if (min != null) input.min = min;
        if (type === 'number' && min === .01) input.step = 'any';
        const wrapper = element('label', label);
        wrapper.append(input);
        rowNode.append(wrapper);
    }
    const remove = element('button', 'Remove', {type: 'button'});
    remove.addEventListener('click', () => {
        rowNode.remove();
        if (container === 'parts') updateThresholds();
    });
    if (container === 'parts') {
        const earlier = element('button', 'Move earlier', {type: 'button'});
        const later = element('button', 'Move later', {type: 'button'});
        earlier.addEventListener('click', () => {
            const previous = rowNode.previousElementSibling;
            if (previous) previous.before(rowNode);
            updateThresholds();
        });
        later.addEventListener('click', () => {
            const next = rowNode.nextElementSibling;
            if (next) next.after(rowNode);
            updateThresholds();
        });
        rowNode.append(earlier, later, element('span', '', {class:'threshold'}));
    }
    rowNode.append(remove);
    byId(container).append(rowNode);
    if (container === 'parts') updateThresholds();
}

function rows(container) {
    return [...byId(container).children].map(rowNode => [...rowNode.querySelectorAll('input')].map(input =>
        input.type === 'checkbox' ? input.checked : input.type === 'number' ? input.valueAsNumber : input.value));
}

function show(id, ...lines) {
    byId(id).replaceChildren(...lines.map(line => element('p', line)));
}

function resolve(form, output, handler) {
    form.addEventListener('submit', event => {
        event.preventDefault();
        try { handler(); }
        catch (error) { show(output, error.message); }
    });
}

const componentFields = [['Component', 'text'], ['Component DC', 'number', 1]];
const helperFields = [['Proficiency bonus', 'number', 0], ['Proficient in the relevant skill', 'checkbox']];
const shiftFields = [['Work hours', 'number', .01], ['Check total', 'number']];

textOptions(field(harvest, 'type'), Object.keys(helianaSkills));
textOptions(field(craft, 'type'), Object.keys(helianaSkills));
textOptions(field(harvest, 'size'), Object.keys(helianaSizes));
textOptions(field(craft, 'category'), Object.keys(helianaManufacturing));
field(harvest, 'size').value = 'Medium';
options(field(harvest, 'cr'), [[0,'0'], [.125,'1/8'], [.25,'1/4'], [.5,'1/2'],
    ...Array.from({length: 30}, (_, i) => [i + 1, i + 1])]);

function updateThresholds() {
    let total = 0;
    let complete = true;
    rows('parts').forEach(([, dc], index) => {
        complete &&= Number.isSafeInteger(dc) && dc > 0;
        if (complete) total += dc;
        byId('parts').children[index].querySelector('.threshold').textContent = complete ? `Cumulative DC ${total}` : '';
    });
}

function harvestGuide() {
    const type = field(harvest, 'type').value;
    const [minutes, helpers] = helianaSizes[field(harvest, 'size').value];
    const ritual = field(harvest, 'ritual');
    byId('ritual').hidden = !helianaRitualTypes.includes(type);
    if (byId('ritual').hidden) ritual.checked = false;
    const essence = helianaHarvestEssence(Number(field(harvest, 'cr').value));
    byId('add-essence').disabled = !essence;
    const skill = helianaSkills[type];
    show('harvest-guide',
        `Assessment uses Intelligence (${skill}). Carving uses ${ritual.checked ? 'your spellcasting ability' : 'Dexterity'} (${skill}).`,
        `Harvesting takes ${minutes} minutes. Up to ${helpers} helpers.`,
        ...(field(harvest, 'solo').checked ? ['The same person makes both checks with disadvantage.'] : []));
}

byId('add-part').addEventListener('click', () => row('parts', componentFields));
byId('add-helper').addEventListener('click', () => row('helpers', helperFields));
byId('add-essence').addEventListener('click', () => {
    const essence = helianaHarvestEssence(Number(field(harvest, 'cr').value));
    if (essence) row('parts', componentFields, [`${essence.name} essence`, essence.componentDC]);
});
harvest.addEventListener('change', harvestGuide);
byId('parts').addEventListener('input', updateThresholds);
row('parts', componentFields);
harvestGuide();

resolve(harvest, 'harvest-result', () => {
    const result = helianaResolveHarvest({
        units: rows('parts').map(([name, dc]) => ({name, dc})),
        helpers: rows('helpers').map(([proficiency, trained]) => ({proficiency, trained})),
        assessment: field(harvest, 'assessment').valueAsNumber,
        carving: field(harvest, 'carving').valueAsNumber,
        size: field(harvest, 'size').value,
        seconds: field(harvest, 'seconds').valueAsNumber,
        uninterrupted: field(harvest, 'uninterrupted').checked
    });
    show('harvest-result', `Harvesting total ${result.total}`,
        ...(result.available ? [] : ['The one-minute start or continuous harvesting requirement was missed.']),
        ...result.outcomes.map(unit => `${unit.name} (cumulative DC ${unit.harvestDC}): ${unit.outcome}`));
});

function craftPlan() {
    const method = field(craft, 'method').value;
    const manufacture = method === 'manufacture' || method === 'forge';
    const enchant = method === 'enchant' || method === 'forge';
    const cook = method === 'cook';
    const [manufacturingDC, hours] = helianaManufacturing[field(craft, 'category').value];
    const manufacturingHours = hours ?? field(craft, 'customHours').valueAsNumber;
    const essenceIndex = Number(field(craft, 'essence').value);
    const essence = helianaEssences[essenceIndex];
    const enchantingHours = essence.hours[Number(field(craft, 'complexity').value)];
    const cookingDC = [12, 16, 20, 24][Number(field(craft, 'ingredients').value) - 1];
    return {manufacture, enchant, cook, manufacturingDC, hours, manufacturingHours,
        essenceIndex, essence, enchantingHours, cookingDC};
}

function updateEssences() {
    const select = field(craft, 'essence');
    const selected = select.value;
    const cook = field(craft, 'method').value === 'cook';
    const entries = helianaEssences.map((entry, i) => [i, entry.name ? `${entry.name} (${entry.rarity})` : `None (${entry.rarity})`]);
    options(select, cook ? entries.slice(1, 5) : entries);
    if ([...select.options].some(option => option.value === selected)) select.value = selected;
}

function craftGuide() {
    const plan = craftPlan();
    for (const [id, visible] of Object.entries({
        physical: plan.manufacture, magical: plan.enchant || plan.cook,
        'manufacturing-checks': plan.manufacture, 'enchanting-checks': plan.enchant, 'cooking-check': plan.cook,
        'weapon-hours': plan.hours === null, 'enchant-skill': plan.enchant, 'ingredient-label': plan.cook,
        'complexity-label': plan.enchant
    })) byId(id).hidden = !visible;
    for (const input of craft.querySelectorAll('input, select, textarea')) {
        input.disabled = Boolean(input.closest('[hidden]'));
    }
    const lines = [];
    if (plan.manufacture) lines.push(`Manufacturing DC ${plan.manufacturingDC}. ${plan.hours === null && !Number.isFinite(plan.manufacturingHours)
        ? 'Enter the hours for this item from the table.' : `${plan.manufacturingHours} hours.`} Use the tool and ability listed for the item. A crafter who has the tool but lacks proficiency rolls with disadvantage.`);
    if (plan.enchant) lines.push(`Enchanting DC ${plan.essence.dc}, ${plan.enchantingHours} hours. Use ${helianaSkills[field(craft, 'type').value]} with the ${plan.manufacture ? 'tool’s ability' : 'spellcasting ability'}. ${plan.manufacture ? 'Use the longer duration for forging.' : 'Use the required magical components and base item.'}`);
    if (plan.cook) lines.push(`Cooking DC ${plan.cookingDC}. Use Constitution with cook’s utensils. Cook for 1 hour, take 10 minutes to eat, and finish eating within 1 hour of cooking. Meal effects last 8 hours.`);
    show('craft-guide', ...lines);
}

function resultLine(label, total, dc, method, essenceIndex) {
    const result = helianaQuirks(total, dc, method, essenceIndex);
    const prefix = `${label}: ${total} against DC ${dc} (margin ${result.margin}).`;
    if (result.destroyed) return `${prefix} Item destroyed.`;
    return `${prefix} ${result.flaws} ${result.flaws === 1 ? 'flaw' : 'flaws'}, ${result.boons} ${result.boons === 1 ? 'boon' : 'boons'}.`;
}

function weighted(container, duration) {
    const shifts = rows(container).map(([hours, total]) => ({hours, total}));
    const check = helianaWeightedCheck(shifts);
    if (!Number.isFinite(duration) || duration <= 0) throw Error('Enter the required hours from the item table.');
    const recorded = shifts.reduce((sum, shift) => sum + shift.hours, 0);
    if (recorded + 1e-8 < duration) throw Error(`Progress: ${recorded} of ${duration} work hours recorded. Save the draft and finish the work before resolving the check.`);
    return check;
}

function drafts() {
    return JSON.parse(localStorage.getItem(draftKey) || '[]');
}

function refreshDrafts(selected = '') {
    const select = byId('projects');
    options(select, [['', 'Choose a draft'], ...drafts().map(draft => [draft.title, draft.title])]);
    select.value = selected;
}

const craftFields = ['method', 'title', 'category', 'customHours', 'essence', 'complexity', 'ingredients',
    'materials', 'type', 'cookTotal', 'cookHelper', 'cookHelperTrained'];
byId('save-project').addEventListener('click', () => {
    try {
        const values = Object.fromEntries(craftFields.map(name => {
            const input = field(craft, name);
            return [name, input.type === 'checkbox' ? input.checked : input.value];
        }));
        const title = values.title.trim();
        if (!title) throw Error('Name the item or recipe before saving the draft.');
        const saved = drafts().filter(draft => draft.title !== title);
        saved.push({title, values, manufacturers: rows('manufacturers'), enchanters: rows('enchanters')});
        localStorage.setItem(draftKey, JSON.stringify(saved));
        refreshDrafts(title);
        show('craft-result', 'Draft saved on this browser.');
    } catch (error) { show('craft-result', error.message); }
});
byId('load-project').addEventListener('click', () => {
    try {
        const draft = drafts().find(item => item.title === byId('projects').value);
        if (!draft) throw Error('Choose a saved draft.');
        for (const name of craftFields) {
            const input = field(craft, name);
            if (input.type === 'checkbox') input.checked = draft.values[name];
            else input.value = draft.values[name];
            if (name === 'method') updateEssences();
        }
        for (const container of ['manufacturers', 'enchanters']) {
            byId(container).replaceChildren();
            for (const shift of draft[container]) row(container, shiftFields, shift);
        }
        craftGuide();
        show('craft-result', 'Draft opened.');
    } catch (error) { show('craft-result', error.message); }
});
for (const button of document.querySelectorAll('[data-add-shift]'))
    button.addEventListener('click', () => row(button.dataset.addShift, shiftFields));

craft.addEventListener('change', event => {
    if (event.target === field(craft, 'method')) updateEssences();
    craftGuide();
});
for (const container of ['manufacturers', 'enchanters']) row(container, shiftFields);
updateEssences();
craftGuide();
try { refreshDrafts(); } catch (error) { show('craft-result', error.message); }

resolve(craft, 'craft-result', () => {
    const p = craftPlan();
    const lines = [];
    if (p.manufacture) lines.push(resultLine('Manufacturing', weighted('manufacturers', p.manufacturingHours), p.manufacturingDC, 'manufacture', 0));
    if (p.enchant) lines.push(resultLine('Enchanting', weighted('enchanters', p.enchantingHours), p.essence.dc, 'enchant', p.essenceIndex));
    if (p.cook) {
        const helper = field(craft, 'cookHelper');
        const bonus = helper.value === '' ? 0 : helianaHelperBonus(helper.valueAsNumber, field(craft, 'cookHelperTrained').checked);
        lines.push(resultLine('Cooking', field(craft, 'cookTotal').valueAsNumber + bonus, p.cookingDC, 'cook', p.essenceIndex));
        lines.push('A newly digested meal replaces the effects of the previous meal.');
    }
    show('craft-result', ...lines, 'Use the matching quirk table for any flaws or boons.');
});
