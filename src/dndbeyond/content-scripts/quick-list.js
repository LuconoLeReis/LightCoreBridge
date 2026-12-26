// Shared presentation, never a second spell executor or a named-spell rules DB.
// Native rows supply availability, casting time, source, level and effect tags.
const wb20QuickSessions = new WeakMap();
const wb20QuickCategories = ["Attack", "Healing", "Smite", "Resurrect", "Protection",
    "Buff", "Debuff", "Control", "Movement", "Detection", "Communication", "Creation", "Utility", "Other"];

function wb20QuickSettings(owner = character) {
    try {
        const value = JSON.parse(owner.getSetting("waybeyond20-quick-list", "{}"));
        return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch (_) { return {}; }
}

function wb20QuickSave(patch, owner = character, settings = {}) {
    if (owner !== character) return;
    owner.mergeCharacterSettings({...settings, "waybeyond20-quick-list": JSON.stringify({...wb20QuickSettings(owner), ...patch})},
        () => { if (owner === character) wayBeyond20RefreshCombinedActions(); });
}

function wb20QuickSession() {
    if (!wb20QuickSessions.has(character))
        wb20QuickSessions.set(character, {spells: [], scanned: false, pending: false, managing: false});
    return wb20QuickSessions.get(character);
}

function wb20QuickTiming(text) {
    const value = String(text || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (/^(1|one)\s*(ba|bonus action)\b/.test(value)) return {cost: "bonusAction", time: "1 Bonus Action"};
    if (/^(1|one)\s*(r|reaction)\b/.test(value)) return {cost: "reaction", time: "1 Reaction"};
    if (/^(1|one)\s*(a|action)\b/.test(value)) return {cost: "action", time: "1 Action"};
    // Longer/unknown casting is NOT a free action. Separate neutral cost/type.
    return {cost: "extended", time: String(text || "Casting time unavailable").trim()};
}

function wb20QuickClassify(spell) {
    const text = `${spell.effect} ${spell.description || ""}`.toLowerCase();
    const categories = new Set();
    if (/\b(?:revival|resurrection|resurrect|return.{0,30}to life|restore.{0,30}to life)\b/.test(text)) categories.add("Resurrect");
    if (spell.damageType === 'Healing' || /\b(?:healing|regain.{0,35}hit points|restore.{0,35}hit points)\b/.test(text)) categories.add("Healing");
    // A title vocabulary is only a display hint. It grants no trigger/cost rule.
    if (/\bsmite\b/i.test(spell.name)) categories.add("Smite");
    if (spell.attack || spell.damage || /\bdamage\b/.test(text)) categories.add("Attack");
    for (const [pattern, category] of [
        [/\b(?:warding|protection|defense|defensive)\b/, "Protection"],
        [/\bbuff\b/, "Buff"], [/\bdebuff\b/, "Debuff"], [/\bcontrol\b/, "Control"],
        [/\b(?:movement|teleportation)\b/, "Movement"], [/\b(?:detection|foreknowledge)\b/, "Detection"],
        [/\bcommunication\b/, "Communication"], [/\bcreation\b/, "Creation"], [/\butility\b/, "Utility"]
    ]) if (pattern.test(text)) categories.add(category);
    if (categories.has("Smite")) categories.delete("Attack");
    return categories.size ? Array.from(categories) : ["Other"];
}

function wb20QuickReadSpells() {
    const text = (row, field) => {
        const el = row.querySelector(`.ct-spells-spell__${field},.ddbc-spells-spell__${field}`);
        return (el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();
    };
    const result = [];
    for (const row of document.querySelectorAll(".ct-spells-spell,.ddbc-spells-spell")) {
        const identity = wayBeyond20NativeSpellIdentity(row);
        if (!identity) continue;
        const action = text(row, "action");
        const button = row.querySelector(".ct-spells-spell__action button,.ddbc-spells-spell__action button");
        // Available sheet entries, not the Manage Spells catalogue. Empty slots
        // do not remove a prepared spell, and class identity is never a gate.
        if (!/(?:cast|use)\s*$/i.test(action) && !/at will/i.test(action)) continue;
        const timing = row.querySelector(".ct-spells-spell__activation [data-original-title],.ddbc-spells-spell__activation [data-original-title]");
        const hit = text(row, "attacking"), effect = text(row, "damage");
        const damageNode = row.querySelector(".ddbc-damage__value,.ct-damage__value,.ddbc-spell-damage-effect__damage");
        const healing = !!row.querySelector('.ddbc-healing-icon,.ct-healing-icon,[aria-label*="healing" i],[data-original-title*="healing" i]') || /\bhealing\b/i.test(row.innerText);
        const effectIcon = row.querySelector('.ddbc-damage-type-icon,.ct-damage-type-icon,.ddbc-healing-icon,.ct-healing-icon');
        // Capture only geometry from the native icon while Spells is mounted.
        // No markup, events, URLs or hidden tooltip text enter a roll value.
        const svg = effectIcon?.querySelector('svg');
        const iconShape = svg ? {viewBox:svg.getAttribute('viewBox'), parts:Array.from(svg.querySelectorAll('path,circle,ellipse,rect,polygon,polyline,line')).map(node=>({tag:node.tagName.toLowerCase(),attrs:Object.fromEntries(['d','cx','cy','r','rx','ry','x','y','x1','x2','y1','y2','width','height','points','fill-rule','clip-rule'].filter(key=>node.hasAttribute(key)).map(key=>[key,node.getAttribute(key)]))}))} : null;
        const spell = {
            name: identity.name, source: identity.source, level: identity.level,
            key: JSON.stringify([identity.name, identity.source, identity.level]),
            ...wb20QuickTiming(timing?.getAttribute("data-original-title") || text(row, "activation")),
            range: text(row, "range") || "--", hit: hit || "--",
            effect: damageNode?.textContent.trim() || effect || "Effect",
            damage: !healing && damageNode ? damageNode.textContent.trim() : "",
            attack: /^[+−-]?\s*\d/.test(hit), notes: text(row, "notes"),
            damageType: healing ? "Healing" : effectIcon?.getAttribute('aria-label')?.replace(/ damage$/i, '') || effectIcon?.querySelector('[data-original-title]')?.getAttribute('data-original-title') || "",
            iconShape,
            action, row
        };
        result.push(spell);
    }
    return result;
}

function wb20QuickObserveSpells() {
    if (!character) return;
    const session = wb20QuickSession(), live = wb20QuickReadSpells();
    wb20QuickRememberOpenDescription();
    if (!live.length) return;
    // Refresh the existing slot cache only while its native controls are
    // already mounted. Notes never initiates a visit or another observer.
    if(typeof wayBeyond20AvailableSpellSlots==='function')wayBeyond20AvailableSpellSlots();
    // Do not persist DOM nodes or trust last-session metadata to cast.
    session.spells = live.map(({row, ...spell}) => spell);
    session.scanned = true;
}

function wb20QuickRememberOpenDescription() {
    // Read only native, identity-checked rules. Do not invent a description
    // from effect tags or borrow text from a same-named different source.
    const pane = document.querySelector(".ct-spell-pane");
    if (!pane) return;
    const spell = wb20QuickSession().spells.find(spell => wayBeyond20NativeSpellPaneMatches(spell));
    if (!spell) return;
    const description = pane?.querySelector(".ct-spell-detail__description,div[class*='styles_description']")?.textContent.trim();
    const preview=pane.querySelector('.ct-spell-pane__heading-preview,.ddbc-spell-pane__heading-preview');
    const school=Array.from(preview?.classList || []).map(c=>c.match(/__heading-preview--school-([a-z]+)$/)?.[1]).find(Boolean);
    const background=preview && getComputedStyle(preview).backgroundImage;
    const icon=school && background?.match(/^url\(["']?(https:\/\/media\.dndbeyond\.com\/media\/spell-school-icons\/[a-z]+\.svg)["']?\)$/)?.[1];
    const art=icon?{school,url:icon}:null,settings=wb20QuickSettings(),patch={};
    if(description && settings.descriptions?.[spell.key]!==description)patch.descriptions={...settings.descriptions,[spell.key]:description};
    const properties=typeof propertyListToDict==='function'?propertyListToDict($(pane).find('.ct-spell-detail [role=list] > div')):{};
    const components=properties['Components'];
    if(components && settings.components?.[spell.key]!==components)patch.components={...settings.components,[spell.key]:components};
    if(JSON.stringify(settings.icons?.[spell.key])!==JSON.stringify(art))patch.icons={...settings.icons,[spell.key]:art};
    if(Object.keys(patch).length)wb20QuickSave(patch);
}

function wb20QuickRenderSpellIcon(button,spell,settings) {
    const art=spell && settings.icons?.[spell.key];
    const candidate=typeof art?.url==='string' && /^https:\/\/media\.dndbeyond\.com\/media\/spell-school-icons\/[a-z]+\.svg$/.test(art.url)?art.url:null;
    const url=candidate!==button._wb20ArtworkFailed?candidate:null;
    const signature=url || 'generic-spell';
    if(button.dataset.wb20Artwork===signature)return;
    button.dataset.wb20Artwork=signature;
    if(url){const image=document.createElement('img');image.className='wb20-spell-school-icon';image.alt='';image.setAttribute('aria-hidden','true');image.addEventListener('error',()=>{if(image.parentElement===button){button._wb20ArtworkFailed=url;wb20QuickRenderSpellIcon(button,spell,settings);}});image.src=url;button.replaceChildren(image);}
    else button.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" d="M3 3h5l2 2 2-2h5v13h-5l-2 2-2-2H3zM10 5v13"/></svg>';
}

function wb20QuickDescriptionText(spell) {
    const description = wb20QuickSettings().descriptions?.[spell.key];
    return description ? `${spell.name}\n\n${description}` :
        `${spell.name}\n\n${wb20QuickSession().descriptionAttempts?.has(spell.key) && !wb20QuickSession().loadingDescription
            ? "Description unavailable from the current sheet. Opening its native details can refresh it."
            : "Description will load automatically when the sheet is free. No spell will be cast."}`;
}

function wb20QuickCanLoadDescriptions() {
    const session = wb20QuickSession();
    return !session.pending && !session.managing && !wayBeyond20NativeCastPending &&
        !document.querySelector(".ct-spell-pane,.alertify:not(.ajs-hidden)") &&
        !$(".ct-sidebar__header:visible").length &&
        wayBeyond20ActiveCharacterSheetTab()?.textContent.trim().toLowerCase() === "actions";
}

function wb20QuickMissingDescriptions() {
    const settings = wb20QuickSettings(), session = wb20QuickSession();
    return [...new Set(wb20QuickGroups().filter(group => !wb20QuickIsHidden(group, settings))
        .flatMap(group => group.spells.filter(spell => spell.key === (group.individual ? group.spells[0]?.key : settings.selected?.[group.key]))
            .map(spell => spell.key)))].filter(key => (!settings.descriptions?.[key] || settings.icons?.[key]===undefined) &&
                !session.descriptionAttempts?.has(key));
}

function wb20QuickAutomaticDiscoveryAllowed() {
    // Explicit per-tab diagnostic only. No saved setting or change to manual casting.
    return new URLSearchParams(window.location.search).get("wb20-passive-startup") !== "1";
}

function wb20QuickScheduleDescriptions() {
    if (!wb20QuickAutomaticDiscoveryAllowed()) return;
    const owner = character, session = wb20QuickSession();
    if (!session.scanned || session.descriptionTimer || !wb20QuickMissingDescriptions().length ||
        !wb20QuickCanLoadDescriptions()) return;
    // One bounded batch, not a recurring poll or one tab round-trip per spell.
    session.descriptionTimer = setTimeout(async () => {
        session.descriptionTimer = null;
        if (owner !== character || !wb20QuickCanLoadDescriptions()) return;
        const keys = wb20QuickMissingDescriptions();
        if (keys.length) await wb20QuickLoadDescription(keys);
    }, 350);
}

async function wb20QuickLoadDescription(key) {
    const owner = character, session = wb20QuickSession();
    const keys = [...new Set(Array.isArray(key) ? key : [key])]
        .filter(key => !wb20QuickSettings().descriptions?.[key] || wb20QuickSettings().icons?.[key]===undefined);
    // Remembered selections share one visit; hovering never moves the sheet.
    // Leave an already-open sidebar/dialog or an in-progress cast alone.
    if (!keys.length || !wb20QuickCanLoadDescriptions()) return;
    session.descriptionAttempts ||= new Set();
    keys.forEach(key => session.descriptionAttempts.add(key));
    session.pending = true;
    session.loadingDescription = true;
    wayBeyond20RefreshCombinedActions();
    try {
        await wb20QuickVisitSpells(async rows => {
          for (const key of keys) {
            if (owner !== character || document.querySelector(".alertify:not(.ajs-hidden)") ||
                wayBeyond20ActiveCharacterSheetTab()?.textContent.trim().toLowerCase() !== "spells") return false;
            const matches = wb20QuickReadSpells().filter(spell => spell.key === key);
            if (matches.length !== 1) continue;
            const spell = matches[0];
            wayBeyond20NativeSpellIdentity(spell.row).label.click();
            let loaded = false;
            for (let n = 0; n < 20 && owner === character; n++) {
                if (document.querySelector(".alertify:not(.ajs-hidden)") ||
                    wayBeyond20ActiveCharacterSheetTab()?.textContent.trim().toLowerCase() !== "spells") return false;
                if (wayBeyond20NativeSpellPaneMatches(spell) && document.querySelector(
                    ".ct-spell-pane .ct-spell-detail__description,.ct-spell-pane div[class*='styles_description']")?.textContent.trim()) {
                    wb20QuickRememberOpenDescription();
                    loaded = true;
                    break;
                }
                await new Promise(resolve => setTimeout(resolve, 75));
            }
            if (!loaded) return false;
          }
          return true;
        });
    } catch (error) {
        // A description is optional presentation, never a reason to break casting.
        console.warn("WayBeyond20: spell description unavailable", error);
    } finally {
        session.pending = false;
        session.loadingDescription = false;
        if (owner === character) wayBeyond20RefreshCombinedActions();
    }
}

async function wb20QuickVisitSpells(callback) {
    const owner = character, previous = wayBeyond20ActiveCharacterSheetTab();
    const previousLabel = previous?.textContent.trim().toLowerCase();
    const spellTab = wayBeyond20CharacterSheetTab("Spells");
    if (!spellTab) return false;
    // A prompt's confirmation click must finish before opening native content.
    await new Promise(resolve => setTimeout(resolve, 0));
    if (owner !== character) return false;
    spellTab.click();
    try {
        let enteredSpells = false;
        for (let attempt = 0; attempt < 30 && owner === character; attempt++) {
            const active = wayBeyond20ActiveCharacterSheetTab()?.textContent.trim().toLowerCase();
            // React does not commit its selected tab synchronously with click().
            // The old tab during that transition is not user navigation away.
            if (active !== "spells") {
                if (enteredSpells || (active && active !== previousLabel)) return false;
                await new Promise(resolve => setTimeout(resolve, 75));
                continue;
            }
            enteredSpells = true;
            const rows = wb20QuickReadSpells();
            if (rows.length) {
                wb20QuickObserveSpells();
                return await callback(rows);
            }
            await new Promise(resolve => setTimeout(resolve, 75));
        }
        return false;
    } finally {
        // Never yank the user back if they navigated away during discovery.
        if (owner === character && wayBeyond20ActiveCharacterSheetTab()?.textContent.trim().toLowerCase() === "spells") {
            wb20QuickObserveSpells();
            wayBeyond20RestoreCharacterSheetTab(previous);
        }
    }
}

function wb20QuickDiscover() {
    if (!wb20QuickAutomaticDiscoveryAllowed()) return;
    if (!character) return;
    const owner = character, session = wb20QuickSession();
    if (session.scanned || session.pending || !wayBeyond20CharacterSheetTab("Spells")) return;
    session.pending = true;
    setTimeout(async () => {
        try {
            if (owner !== character || document.querySelector(".alertify:not(.ajs-hidden)") ||
                wayBeyond20ActiveCharacterSheetTab()?.textContent.trim().toLowerCase() !== "actions") return;
            session.scanned = true; // Bounded once per sheet load; Manage can retry.
            await wb20QuickVisitSpells(() => true);
        } catch (error) { console.warn("WayBeyond20: spell list discovery failed", error); }
        finally {
            session.pending = false;
            if (owner === character && session.scanned) wayBeyond20RefreshCombinedActions();
        }
    }, 500);
}

function wb20QuickGroups() {
    if (wb20QuickAllActionsEnabled()) return wb20QuickIndividualSpells();
    const settings = wb20QuickSettings(), groups = new Map();
    for (const spell of wb20QuickSession().spells) {
        const override = settings.categories?.[spell.key];
        const categories = wb20QuickCategories.includes(override) ? [override] : wb20QuickClassify(spell);
        for (const category of categories) {
            const title = `${spell.level === 0 ? "Cantrip" : "Spell"}: ${category}`;
            const key = JSON.stringify(["spell-category", spell.level === 0, category, spell.cost, spell.time]);
            if (!groups.has(key)) groups.set(key, {key, name: title, cost: spell.cost, time: spell.time,
                defaultVisible: category === "Attack" || category === "Healing", spells: []});
            groups.get(key).spells.push(spell);
        }
    }
    return Array.from(groups.values());
}

function wb20QuickAllActionsEnabled() {
    return !!character && character.getSetting("waybeyond20-all-actions", false) === true;
}

function wb20QuickIndividualSpells(spells = wb20QuickSession().spells) {
    const groups = new Map();
    for (const spell of spells) {
        // Different casting levels share a row; different sources remain identifiable.
        const key = JSON.stringify(["individual-spell", spell.name, spell.source]);
        if (!groups.has(key)) groups.set(key, {key, name:spell.name, individual:true,
            defaultVisible:true, spells:[]});
        groups.get(key).spells.push(spell);
    }
    for (const group of groups.values()) {
        group.spells.sort((a,b)=>a.level-b.level || a.action.localeCompare(b.action));
        const costs=new Set(group.spells.map(spell=>spell.cost)), times=new Set(group.spells.map(spell=>spell.time));
        group.cost=costs.size===1 ? group.spells[0].cost : 'extended';
        group.time=times.size===1 ? group.spells[0].time : 'Varies by casting option';
    }
    return Array.from(groups.values());
}

async function wb20QuickCastIndividual(key) {
    const owner=character, session=wb20QuickSession();
    const turn=typeof wayBeyond20AttackActivationTurnKey==='function' ? wayBeyond20AttackActivationTurnKey() : null;
    const current=()=>owner===character && wb20QuickAllActionsEnabled() &&
        (turn===null || turn===wayBeyond20AttackActivationTurnKey());
    if (session.pending || wayBeyond20NativeCastPending) return;
    // Open the exact spell pane and run its normal roll, without a native Cast/Use click.
    const openAndCast=async(spell,options)=>{
        const identity=wayBeyond20NativeSpellIdentity(spell.row);
        if (options && document.querySelector('.ct-spell-pane') && !wayBeyond20NativeSpellPaneMatches(identity))
            document.querySelector('.ddbc-character-tidbits__menu-callout')?.click();
        identity.label.click();
        for(let n=0;n<20 && current();n++) {
            if(wayBeyond20NativeSpellPaneMatches(identity)) {await execute('ct-spell-pane',...(options?[options]:[]));return true;}
            await new Promise(resolve=>setTimeout(resolve,75));
        }
        alertify.warning("The spell's native details did not open. Nothing was cast.");return false;
    };
    session.pending=true; wayBeyond20NativeCastPending=true;
    try {
        const group = wb20QuickIndividualSpells(session.spells).find(item => item.key === key);
        const selected = group?.spells.find(spell => spell.level > 0 && /cast$/i.test(spell.action));
        const description = selected && wb20QuickSettings(owner).descriptions?.[selected.key];
        if (selected && typeof wb20SpellRuleIdentity === 'function' &&
            wb20SpellRuleIdentity(selected.name, description) === 'Magic Missile') {
            const tab = wayBeyond20ActiveCharacterSheetTab();
            return await wb20CastMissilesFromList({...selected, description,
                current: () => current() && wayBeyond20ActiveCharacterSheetTab() === tab});
        }
        await wb20QuickVisitSpells(async()=>{
            if (!current()) return false;
            const group=wb20QuickIndividualSpells(wb20QuickReadSpells()).find(item=>item.key===key);
            if (!group) {alertify.warning("This spell is no longer in the available Spells list. Nothing was cast.");return false;}
            const esc=wayBeyond20EscapeFollowupText;
            const slots=typeof wayBeyond20AvailableSpellSlots==='function' ? wayBeyond20AvailableSpellSlots() : [];
            const counts=Array.from(new Set(group.spells.filter(spell=>spell.level>0).map(spell=>spell.level))).map(level=>{
                const state=typeof wayBeyond20SpellSlotState==='function' ? wayBeyond20SpellSlotState(level) : null;
                return `Level ${level}: ${state ? state.available : 'unknown'} slot${state?.available===1?'':'s'} remaining`;
            });
            const options=group.spells.map((spell,index)=>{
                const available=slots.find(pool=>pool.level===spell.level)?.available;
                const use=/^use$/i.test(spell.action.trim());
                const label=spell.level===0 ? 'Cantrip (no slot)' : use ? `Level ${spell.level}: feature/free use` :
                    `Level ${spell.level}: spell slot (${available===undefined?'check remaining slots':available+' remaining'})`;
                return `<option value="${index}">${esc(label+' ('+spell.time+')')}</option>`;
            });
            const form=await dndbeyondDiceRoller._prompter.prompt(`Cast ${group.name}`,
                `<form class="wb20-individual-cast"><p>${esc(group.spells[0].source || 'Spell')}</p><label>Cast using<select name="casting-option">${options.join('')}</select></label><p class="wb20-slot-summary">${esc(counts.join(' · ') || 'No spell slot required.')}</p><p>Only casting options supplied by the current D&D Beyond Spells list are shown.</p></form>`,"Cast","Cancel");
            if (!form || !current() || wayBeyond20ActiveCharacterSheetTab()?.textContent.trim().toLowerCase()!=='spells') return false;
            const choice=String(form.find('[name="casting-option"]').val());
            if (!/^\d+$/.test(choice) || !group.spells[Number(choice)]) return false;
            const selected=group.spells[Number(choice)];
            const locate=()=>{
                const matches=wb20QuickReadSpells().filter(spell=>spell.key===selected.key && spell.action===selected.action);
                if (matches.length===1) return matches[0];
                alertify.warning("The selected casting option changed. Nothing was cast. Check the Spells tab.");return null;
            };
            let spell=locate();
            if (!spell) return false;
            const button=spell.row.querySelector('.ct-spells-spell__action button,.ddbc-spells-spell__action button');
            if (typeof wb20IsFamiliarFriendCast === 'function' && wb20IsFamiliarFriendCast(spell) &&
                /(?:cast|use)$/i.test(spell.action.trim())) {
                return wayBeyond20RunNativeSpellCast(spell.row,spell.action.trim().toLowerCase());
            }
            const use=/use$/i.test(selected.action.trim()), usesSlot=spell.level>0 && !use;
            const blocked=!!button && (button.disabled || button.getAttribute('aria-disabled')==='true');
            const pool=usesSlot && typeof wayBeyond20SpellSlotState==='function' ? wayBeyond20SpellSlotState(spell.level) : null;
            // Advise, never block: empty, unknown or natively disabled resources need an
            // explicit Proceed. That cast is sent without any automatic payment.
            // Magic Missile's own dialog can change the level, warns about empty slots and pays.
            const ownPayment=usesSlot && typeof wb20MissilePrepare==='function' && /^magic missile$/i.test(group.name.trim());
            if (!ownPayment && (blocked || (usesSlot && !(pool?.available>0)))) {
                const reason=usesSlot && pool?.available===0 ? `No level ${spell.level} spell slots remain.` :
                    usesSlot && !pool ? `The number of level ${spell.level} spell slots could not be read.` :
                    'D&D Beyond shows this casting option as unavailable.';
                const proceed=await dndbeyondDiceRoller._prompter.prompt(`${group.name}: check resources`,
                    `<form class="wb20-individual-cast-warning"><p>${esc(reason)}</p><p>Proceed anyway? The spell will be sent, but no slot or use will be deducted. Check your resources manually.</p></form>`,"Proceed","Cancel");
                if (!proceed || !current() || wayBeyond20ActiveCharacterSheetTab()?.textContent.trim().toLowerCase()!=='spells') return false;
                spell=locate();
                if (!spell) return false;
                if (typeof resetHijackQuickRollState==='function') resetHijackQuickRollState();
                return openAndCast(spell,{nativeCast:()=>{
                    if(owner===character)alertify.warning(`${group.name} was sent. No slot or use was deducted; check your resources manually.`);
                }});
            }
            // Upcast rows include a native base-level prefix, e.g. "1stCast".
            if (button && /(?:cast|use)$/i.test(button.textContent.trim())) {
                await wayBeyond20RunNativeSpellCast(spell.row,button.textContent.trim().toLowerCase());
                return true;
            }
            if (spell.level===0) return openAndCast(spell);
            alertify.warning("The spell's native casting control is unavailable. Nothing was cast.");return false;
        });
    } finally {
        session.pending=false; wayBeyond20NativeCastPending=false;
        if(owner===character)wayBeyond20RefreshCombinedActions();
    }
}

function wb20QuickStandardActions(root) {
    if (!wb20QuickAllActionsEnabled() || typeof WB20_COMBAT_ACTIONS==='undefined') return [];
    const names=Array.from(root.querySelectorAll('.ct-combat-attack:not(.wb20-quick-row) .ct-combat-attack__label,.ddbc-combat-attack:not(.wb20-quick-row) .ddbc-combat-attack__label,.wb20-feature-option .wb20-feature-option-name'))
        .map(node=>node.textContent.trim().toLowerCase());
    return [...Object.keys(WB20_COMBAT_ACTIONS),'Grapple','Shove','Ready','Improvise'].filter(name=>!names.includes(name.toLowerCase())).map(name=>({
        key:JSON.stringify(['standard-action',name]), name, standard:true, cost:'action',time:'1 Action',defaultVisible:true
    }));
}

function wb20QuickDuplicateSpell(entry) {
    if (!wb20QuickAllActionsEnabled() || entry.row.classList.contains('wb20-quick-row')) return false;
    const type=entry.row.querySelector('.ct-combat-attack__meta,.ddbc-combat-attack__meta,.ct-combat-attack__meta-item,.ddbc-combat-attack__meta-item')?.textContent || '';
    return /\bspell|\bcantrip/i.test(type) && wb20QuickIndividualSpells().some(group=>group.name===entry.name);
}

async function wb20QuickTakeStandard(name) {
    if (!wb20QuickAllActionsEnabled()) return false;
    if (!['Grapple','Shove','Ready','Improvise'].includes(name)) return wb20TakeCombatAction(name);
    const owner=character,turn=wayBeyond20AttackActivationTurnKey(),session=wb20QuickSession();
    if(session.pending)return false;
    session.pending=true;
    try {
        const attack=['Grapple','Shove'].includes(name);
        const text=attack ? `Replace one Unarmed Strike with ${name}. Resolve the target's saving throw and eligibility using your sheet and the DM's ruling. LightCore records one attack; it does not roll damage or automatically apply a condition.` : name==='Ready' ?
            "Declare a trigger and a non-spell response. This records your Action now. Spend your Reaction only if you take the response. To ready a spell, use its own casting controls and resolve the held spell with your DM instead." :
            "Describe your proposed action. The DM determines its check and effects. This records your Action; it does not roll a check or apply an effect. Avoid recording the same Action twice if you use another activation.";
        const form=await dndbeyondDiceRoller._prompter.prompt(name,`<form><p>${wayBeyond20EscapeFollowupText(text)}</p><label>Target / details (optional)<input name="details" maxlength="500"></label></form>`,attack?'Record attack':'Record Action','Cancel');
        if(!form || owner!==character || turn!==wayBeyond20AttackActivationTurnKey() || !wb20QuickAllActionsEnabled())return false;
        return sendRollWithCharacter('trait',0,{name,description:text+'\n'+String(form.find('[name="details"]').val() || '').slice(0,500),
            'source-type':'Combat maneuver','waybeyond20-resource-costs':[],
            'waybeyond20-turn-resource':{resource:'action',actionType:attack?'Attack':name,name}});
    } finally {session.pending=false;}
}

async function wb20QuickCast(key) {
    const owner = character, session = wb20QuickSession();
    if (session.pending || wayBeyond20NativeCastPending) return;
    session.pending = true;
    wayBeyond20NativeCastPending = true;
    try {
        const result = await wb20QuickVisitSpells(async rows => {
            const matches = rows.filter(spell => spell.key === key);
            if (matches.length !== 1) return false;
            const spell = matches[0];
            const button = spell.row.querySelector(".ct-spells-spell__action button,.ddbc-spells-spell__action button");
            if (button?.disabled) return false;
            const action = button?.textContent.trim().toLowerCase();
            // Existing native casting path owns all spell effects and payment.
            // Unsupported native controls open details rather than guessing.
            if (button && /(?:cast|use)\s*$/.test(action)) {
                await wayBeyond20RunNativeSpellCast(spell.row, action);
                return true;
            }
            if (spell.level === 0) {
                const identity = wayBeyond20NativeSpellIdentity(spell.row);
                identity.label.click();
                for (let n = 0; n < 20 && owner === character; n++) {
                    if (wayBeyond20NativeSpellPaneMatches(identity)) {
                        await execute("ct-spell-pane");
                        return true;
                    }
                    await new Promise(resolve => setTimeout(resolve, 75));
                }
            }
            return false;
        });
        if (!result && owner === character)
            alertify.warning("This spell's current casting control was unavailable or ambiguous. Nothing was cast. Check the Spells tab.");
    } finally { session.pending = false; wayBeyond20NativeCastPending = false; }
}

function wb20QuickSimpleFormula(value) {
    const formula = String(value || "").toLowerCase().replace(/\s+/g, "");
    if (!formula || formula.length > 240) return null;
    // Exact, bounded grammar shared by the current local and VTT dice paths.
    // ro<= is a one-time reroll, not an unbounded recursive reroll.
    const termPattern = /[+-]?(?:\d*d(?:100|20|12|10|8|6|4)(?:ro<=\d+)?(?:(?:dl|dh|kl|kh)\d+)?(?:min\d+)?|\d+(?:\.\d{1,2})?)/g;
    const terms = formula.match(termPattern) || [];
    if (terms.join("") !== formula || terms.slice(1).some(term => !/^[+-]/.test(term))) return null;
    let dice = 0;
    for (const term of terms) {
        const match = term.match(/^[+-]?(\d*)d(\d+)/);
        if (match) {
            const count = Number(match[1] || 1);
            if (count < 1 || count > 100) return null;
            dice += count;
            const reroll = term.match(/ro<=(\d+)/), keepDrop = term.match(/(dl|dh|kl|kh)(\d+)/), minimum = term.match(/min(\d+)/);
            if (reroll && (Number(reroll[1]) < 1 || Number(reroll[1]) > Number(match[2]))) return null;
            if (keepDrop && (Number(keepDrop[2]) < 1 || Number(keepDrop[2]) > count)) return null;
            if (minimum && Number(minimum[1]) > 100000) return null;
        } else if (Math.abs(Number(term)) > 100000) return null;
    }
    // Existing VTT minimum-total translation expects space-separated terms.
    return dice <= 100 ? (formula.includes('min') ? terms.map(term=>/^[+-]/.test(term) ? `${term[0]} ${term.slice(1)}` : term).join(' ') : formula) : null;
}

const wb20QuickDamageTypes = ["Acid", "Bludgeoning", "Cold", "Fire", "Force", "Lightning",
    "Necrotic", "Piercing", "Poison", "Psychic", "Radiant", "Slashing", "Thunder"];

// Braces belong to WB20, not to a destination's dice-pool syntax. Validate and
// split them before dispatch; retain the complete expression for the result.
function wb20QuickFormulaParts(value, fallbackType = "") {
    const input = String(value || "").replace(/\s+/g, "");
    if (!input || input.length > 240) return null;
    const aliases = {a:"Acid", b:"Bludgeoning", c:"Cold", f:"Fire", fo:"Force", l:"Lightning",
        n:"Necrotic", p:"Piercing", po:"Poison", ps:"Psychic", r:"Radiant", s:"Slashing", t:"Thunder", d:"Divine"};
    const types = [...wb20QuickDamageTypes, "Divine"];
    const parts = [];
    const chunks = input.match(/[+-]?(?:\{[^{}]+\}|[^{}+\-]+)/g) || [];
    if (chunks.join("") !== input || chunks.slice(1).some(s => !/^[+-]/.test(s))) return null;
    for (const chunk of chunks) {
        const sign = chunk[0] === "-" ? "-" : "+";
        const body = chunk.replace(/^[+-]/, "");
        let type = fallbackType, expression = body;
        if (body.startsWith("{")) {
            const match = body.match(/^\{([a-z]+):(.+)\}$/i);
            if (!match) return null;
            type = types.find(t => t.toLowerCase() === match[1].toLowerCase()) || aliases[match[1].toLowerCase()];
            if (!type) return null;
            expression = match[2];
        }
        const formula = wb20QuickSimpleFormula(expression);
        if (!formula) return null;
        // Distribute subtraction over a whole typed group, without changing
        // the semantics of reroll / keep / minimum modifiers inside it.
        const terms = formula.replace(/\s+/g, "").match(/[+-]?[^+-]+/g);
        const signed = terms.map(term => {
            const negative = (term[0] === "-") !== (sign === "-");
            return (negative ? "-" : "+") + term.replace(/^[+-]/, "");
        }).join("");
        parts.push({type, formula: signed});
    }
    const combined = wb20QuickSimpleFormula(parts.map(p=>p.formula).join(""));
    if (!combined) return null; // Enforce the dice budget across all groups.
    const grouped = new Map();
    parts.forEach(p => grouped.set(p.type, (grouped.get(p.type) || "") + p.formula));
    return {formula: combined, display: input, typed: input.includes("{"),
        parts: Array.from(grouped, ([type, formula]) => ({type, formula: wb20QuickSimpleFormula(formula.replace(/^\+/, ""))}))};
}

function wb20QuickFormula(value) {
    if (!String(value || "").includes("{")) return wb20QuickSimpleFormula(value);
    const parsed = wb20QuickFormulaParts(value);
    return parsed ? parsed.display : null;
}

async function wb20QuickRollCustom(id) {
    const owner = character, session = wb20QuickSession();
    if (session.pending) return;
    const item = wb20QuickSettings().custom?.find(item => item.id === id);
    const formula = wb20QuickFormula(item?.formula);
    if (!item || !formula) return;
    session.pending = true;
    try {
        const damageType = wb20QuickDamageTypes.includes(item.damageType) ? item.damageType : "";
        const args = {name: item.name + (damageType ? ` (${damageType} damage)` : ""), modifier: formula,
            description: item.notes || "", "damage-type": damageType, "waybeyond20-custom-formula": true};
        const parsed = wb20QuickFormulaParts(formula, damageType);
        if (parsed?.typed) {
            args.name = item.name;
            args["waybeyond20-damage-parts"] = parsed.parts;
        }
        if (["action", "bonusAction", "reaction"].includes(item.cost))
            wayBeyond20AttachTurnResource(args, item.cost, {name: item.name, rollType: "custom"});
        if (owner === character) await sendRollWithCharacter("custom", formula, args);
    } finally { session.pending = false; }
}

// Display only: component prices never spend inventory or gate a cast.
function wb20QuickSpellNotes(spell, settings = wb20QuickSettings()) {
    if (!spell) return {text:'',title:''};
    const notes=String(spell.notes || '').replace(/\b1\s+(?:Bonus Action|Action|Reaction)\s*[·,]?\s*/gi,'').trim();
    const components=String(settings.components?.[spell.key] || '');
    const description=String(settings.descriptions?.[spell.key] || '');
    // Only a native Components value or a parenthetical component clause can
    // establish per-cast consumption. Unrelated gold/consumption in prose cannot.
    const clauses=[components,...(description.match(/\([^)]{0,600}\b(?:worth|value|cost)[^)]{0,600}\)/gi)||[])].filter(Boolean);
    let material='';
    for(const clause of clauses){
        const price=clause.match(/\b(\d[\d,]*(?:\.\d+)?)\s*(cp|sp|ep|gp|pp)\b/i);
        const consumed=/\bconsum(?:e[sd]?|ing|ption)\b/i.test(clause) && !/\b(?:not|never)\s+consumed\b|does\s+not\s+consume/i.test(clause);
        if(price){material=price[1]+' '+price[2].toUpperCase()+(consumed?'/cast':' material');break;}
        if(consumed && /\b(?:costly|worth|value|cost)\b/i.test(clause)){material='Costly material/cast';break;}
    }
    let slots='';
    // Read the existing native slot cache; never visit another tab or infer a
    // slot spend just to draw Notes. Unknown counts are not shown as zero.
    if(Number(spell.level)>0 && /^cast$/i.test(String(spell.action || '').trim()) && typeof wayBeyond20AvailableSpellSlots==='function'){
        const available=wayBeyond20AvailableSpellSlots();
        if(typeof wayBeyond20SpellSlotCache!=='undefined' && Array.isArray(wayBeyond20SpellSlotCache)){
            const count=available.find(pool=>pool.level===Number(spell.level))?.available || 0;
            slots=`${count} slot${count===1?'':'s'} left`;
        }
    }
    return {text:[material,slots,notes].filter(Boolean).join(' · '),title:components || (material?clauses.join(' '):'')};
}

async function wb20QuickOpenDetails(key) {
    const owner=character,spell=wb20QuickSession().spells.find(spell=>spell.key===key);if(!spell)return;
    await wb20QuickLoadDescription(key);
    if(owner!==character)return;
    const text=wb20QuickSettings().descriptions?.[key] || wb20QuickDescriptionText(spell);
    if(typeof wb20OpenFeatureDetails==='function')return wb20OpenFeatureDetails(spell.name,text);
}

function wb20QuickRows(root) {
    const settings = wb20QuickSettings(), retained = new Set(), entries = [];
    const definitions = [
        ...wb20QuickGroups(),
        ...wb20QuickStandardActions(root),
        ...(settings.custom || []).map(item => ({...item, key: `custom:${item.id}`, custom: true}))
    ];
    for (const definition of definitions) {
        let row = Array.from(root.querySelectorAll(":scope > .wb20-quick-row")).find(row => row._wb20Key === definition.key);
        if (!row) {
            row = document.createElement("div");
            row.className = "ddbc-combat-attack wb20-quick-row";
            row._wb20Key = definition.key;
            const template = root.querySelector(".ddbc-combat-attack:not(.wb20-quick-row)");
            for (const cls of template?.classList || []) if (cls.startsWith("styles_attack__")) row.classList.add(cls);
            row.innerHTML = '<button type="button" class="wb20-feature-option-icon">✦</button><div class="ddbc-combat-attack__name"><span class="wb20-feature-option-name"></span><div class="wb20-talent-category"></div></div><div class="ddbc-combat-attack__range"></div><div class="ddbc-combat-attack__action"></div><div class="ddbc-combat-attack__damage"></div><div class="ddbc-combat-attack__notes"></div>';
            root.append(row);
            row.querySelector("button").addEventListener("click", event => {
                event.preventDefault(); event.stopPropagation();
                if (row._wb20Owner !== character || !row.isConnected) return;
                const promise = row._wb20Definition.custom
                    ? wb20QuickRollCustom(row._wb20Definition.id)
                    : row._wb20Definition.standard ? wb20QuickTakeStandard(row._wb20Definition.name)
                    : row._wb20Definition.individual ? wb20QuickCastIndividual(row._wb20Definition.key)
                    : row._wb20Selected ? wb20QuickCast(row._wb20Selected) : null;
                promise?.catch(error => { console.warn("WayBeyond20: quick-list activation failed", error); alertify.warning("The activation did not finish. Check its result before retrying."); });
            });
        }
        row._wb20Owner = character; row._wb20Definition = definition;
        const set = (selector, value) => {
            const el = row.querySelector(selector);
            if (selector === ".ddbc-combat-attack__range" && typeof wb20SetActionRange === "function") wb20SetActionRange(el,value);
            else if (el.textContent !== value) el.textContent = value;
        };
        const mainLabel = row.querySelector('.wb20-feature-option-name');
        const subtitle = row.querySelector(".wb20-talent-category");
        let selected;
        if (definition.individual || definition.standard) {
            selected=definition.individual ? definition.spells[0] : null;
            if(mainLabel.classList.contains('wb20-spell-choice'))mainLabel.classList.remove('wb20-spell-choice');
            let label=mainLabel.querySelector('.wb20-individual-name');
            if(!label) {
                label=document.createElement('button');label.type='button';label.className='wb20-feature-option-name wb20-individual-name';
                label.addEventListener('click',()=>{
                    if(row._wb20Owner!==character)return;
                    if(row._wb20Definition.standard)wb20QuickTakeStandard(row._wb20Definition.name).catch(console.warn);
                    else if(row._wb20Selected)wb20QuickOpenDetails(row._wb20Selected).catch(console.warn);
                });
                mainLabel.replaceChildren(label);
            }
            if(label.textContent!==definition.name)label.textContent=definition.name;
            set('.wb20-talent-category',definition.standard ? (['Grapple','Shove'].includes(definition.name)?'Unarmed Strike option':'Standard action') :
                `${selected.source || 'Spell'} · ${selected.level===0?'Cantrip':'Spell'}`);
        } else if (!definition.custom) {
            const key = settings.selected?.[definition.key];
            selected = definition.spells.find(spell => spell.key === key);
            let select = mainLabel.querySelector("select");
            if (!select) {
                select = document.createElement("select");
                const caption = document.createElement("span");
                caption.className = "wb20-spell-choice-caption"; caption.setAttribute("aria-hidden", "true");
                mainLabel.classList.add("wb20-spell-choice");
                mainLabel.replaceChildren(select, caption);
                select.addEventListener("change", event => {
                    event.stopPropagation();
                    if (row._wb20Owner !== character) return;
                    wb20QuickSave({selected: {...wb20QuickSettings().selected, [definition.key]: select.value}});
                    if (select.value) wb20QuickLoadDescription(select.value).catch(error =>
                        console.warn("WayBeyond20: spell description unavailable", error));
                });
            }
            const options = [["", "Select a spell"], ...definition.spells.map(spell =>
                [spell.key, `${spell.name} · ${spell.source || "Spell"} · ${spell.level ? `Level ${spell.level}` : "Cantrip"}`])];
            const signature = JSON.stringify(options);
            if (select.dataset.options !== signature) {
                select.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
                select.dataset.options = signature;
            }
            const accessible = `${definition.name} (${definition.time})`;
            if (select.getAttribute("aria-label") !== accessible) select.setAttribute("aria-label", accessible);
            if (select.value !== (selected?.key || "")) select.value = selected?.key || "";
            const caption = mainLabel.querySelector(".wb20-spell-choice-caption");
            const level = Number(selected?.level);
            const ordinal = level === 1 ? '1st' : level === 2 ? '2nd' : level === 3 ? '3rd' : `${level}th`;
            const captionText = selected ? `${level > 0 ? ordinal + ' · ' : ''}${selected.name}` : "Select a spell";
            if (caption.textContent !== captionText) caption.textContent = captionText;
            set('.wb20-talent-category', definition.name);
            const help = selected ? wb20QuickDescriptionText(selected) : "Select a spell to see its description.";
            if (select.title !== captionText) select.title = captionText;
            if (select.getAttribute("aria-description") !== help) select.setAttribute("aria-description", help);
        } else { set('.wb20-feature-option-name', definition.name); set(".wb20-talent-category", "Custom roll"); }
        row._wb20Selected = selected?.key || null;
        row._wb20PresentationSpell = selected || null;
        const icon = row.querySelector("button");
        if(!definition.custom)wb20QuickRenderSpellIcon(icon,selected,settings);
        const disabled = !!wb20QuickSession().loadingDescription || (!definition.custom && !definition.standard && !selected);
        if (icon.disabled !== disabled) icon.disabled = disabled;
        const title = definition.custom ? `Roll ${definition.name}` : definition.standard ? `Use ${definition.name}` : selected ? `Cast ${selected.name} (${definition.time})` : "Select a spell first";
        if (icon.title !== title) { icon.title = title; icon.setAttribute("aria-label", title); }
        set(".ddbc-combat-attack__range", definition.custom ? definition.range || "--" : selected?.range || "--");
        set(".ddbc-combat-attack__action", definition.custom ? "--" : selected?.hit || "--");
        set(".ddbc-combat-attack__damage", definition.custom ? definition.formula +
            (wb20QuickDamageTypes.includes(definition.damageType) ? ` ${definition.damageType}` : "") : selected?.effect || "--");
        const sortFormula = definition.custom ? definition.formula : selected?.damage || "";
        if (row.dataset.wb20SortFormula !== sortFormula) row.dataset.wb20SortFormula = sortFormula;
        const displayNotes=definition.standard ? {
            text:['Grapple','Shove'].includes(definition.name)?'1 attack; target save':'',
            title:typeof WB20_COMBAT_ACTIONS!=='undefined' ? WB20_COMBAT_ACTIONS[definition.name] || 'An Unarmed Strike option; resolve the target save with the DM.' : ''
        } : definition.custom?{text:definition.notes || "",title:""}:wb20QuickSpellNotes(selected,settings);
        const notesCell=row.querySelector('.ddbc-combat-attack__notes');
        if(!definition.custom && selected && typeof wb20SetActionNote==='function'){
            wb20SetActionNote(notesCell,displayNotes.text || 'Read spell',()=>{if(row._wb20Owner===character)return wb20QuickOpenDetails(row._wb20Selected);},'Read '+selected.name+': full details');
        } else set(".ddbc-combat-attack__notes", displayNotes.text);
        if(notesCell.title!==displayNotes.title)notesCell.title=displayNotes.title;
        retained.add(row);
        entries.push({row, name: definition.name, key: definition.key, cost: definition.cost, defaultVisible: definition.defaultVisible,
            group: definition.cost === "special" || definition.cost === "extended" ? "action" : definition.cost});
    }
    for (const row of root.querySelectorAll(":scope > .wb20-quick-row")) if (!retained.has(row)) row.remove();
    wb20QuickScheduleDescriptions();
    return entries;
}

function wb20QuickRowKey(entry) {
    return entry.key || JSON.stringify(["native", entry.name, entry.cost,
        entry.row.querySelector(".ct-combat-attack__meta-item,.ddbc-combat-attack__meta-item")?.textContent.trim() || ""]);
}

function wb20QuickIsHidden(entry, settings = wb20QuickSettings()) {
    const key = wb20QuickRowKey(entry);
    if ((settings.hidden || []).includes(key)) return true;
    if ((settings.shown || []).includes(key)) return false;
    return entry.defaultVisible === false;
}

async function wb20QuickManage(root) {
    const owner = character, session = wb20QuickSession();
    if (session.managing || session.pending) return;
    session.managing = true;
    const escape = wayBeyond20EscapeFollowupText;
    try {
        let draft = wb20QuickSettings();
        const initialAllActions = wb20QuickAllActionsEnabled();
        let allActions = initialAllActions;
        for (;;) {
            const entries = Array.from(new Map((root._wb20QuickEntries || []).map(entry => [wb20QuickRowKey(entry), entry])).entries());
            const categories = spell => ['<option value="">Use detected category: ' + escape(wb20QuickClassify(spell).join(', ')) + '</option>', ...wb20QuickCategories.map(value => `<option>${value}</option>`)].join("");
            const costOptions = value => ["action", "bonusAction", "reaction", "special"].map(cost =>
                `<option value="${cost}"${cost === value ? " selected" : ""}>${({action:"Action",bonusAction:"Bonus Action",reaction:"Reaction",special:"Free/Special"})[cost]}</option>`).join("");
            const customFields = (item, index) => `<fieldset class="wb20-custom-editor"><legend>${index === "new" ? "Add custom line" : escape(item.name)}</legend>` +
                `<label>Name<input name="custom-${index}-name" maxlength="80" value="${escape(item.name || "")}"></label>` +
                `<label>Cost<select name="custom-${index}-cost">${costOptions(item.cost || "special")}</select></label>` +
                `<label>Formula<input name="custom-${index}-formula" placeholder="4d6dl1+1d4+3" maxlength="240" value="${escape(item.formula || "")}"></label>` +
                `<label>Damage type<select name="custom-${index}-damageType"><option value="">None (general roll)</option>` +
                wb20QuickDamageTypes.map(type=>`<option${item.damageType === type ? " selected" : ""}>${type}</option>`).join("") + '</select></label>' +
                `<label>Range<input name="custom-${index}-range" maxlength="60" value="${escape(item.range || "")}"></label>` +
                `<label>Notes<input name="custom-${index}-notes" maxlength="240" value="${escape(item.notes || "")}"></label>` +
                (index === "new" ? "" : `<label><input type="checkbox" name="remove-${index}">Remove this custom line</label>`) + "</fieldset>";
            const html = '<form class="wb20-quick-manager">' +
                `<label><input type="checkbox" name="all-spells-actions"${allActions ? " checked" : ""}>All Spells and Actions</label>` +
                '<p>Show each available spell and standard actions like Dash and Grapple on this character’s Actions tab. Turn off to use spell categories.</p><p>' +
                'Uncheck entries below to hide them. Nothing is removed from your character sheet. Identical equipped weapon copies appear once and share a visibility choice.</p>' +
                '<label><input type="checkbox" name="refresh-spells">Refresh spells from the current Spells tab when saving</label>' +
                '<div class="wb20-quick-checks">' + entries.map(([key, entry], index) =>
                    `<label><input type="checkbox" name="visible-${index}"${wb20QuickIsHidden(entry, draft) ? "" : " checked"}>${escape(entry.name)} <small>${escape(({action:"Action",bonusAction:"Bonus Action",reaction:"Reaction",special:"Free/Special",extended:"Longer/other casting time"})[entry.cost] || entry.cost)}</small></label>`).join("") + "</div>" +
                '<details><summary>Spell categories</summary><p>Adjust uncertain classifications. Casting times stay separate. Discovery reads the current Spells list; clear its search and select All if spells are missing.</p>' +
                session.spells.map((spell, index) => `<label>${escape(spell.name)} (${escape(spell.source)}, level ${spell.level})<select name="category-${index}">` +
                    categories(spell).replace(draft.categories?.[spell.key] ? `<option>${draft.categories[spell.key]}</option>` : 'value=""', draft.categories?.[spell.key] ? `<option selected>${draft.categories[spell.key]}</option>` : 'value="" selected') +
                    "</select></label>").join("") + "</details>" +
                '<details><summary>Custom lines</summary><div class="wb20-custom-help">' +
                '<p><strong>Dice formulas</strong><br>Combine dice and numbers with <code>+</code> or <code>-</code>. Try <code>4d6dl1+1d4+3</code>. The formula appears in the result.</p>' +
                '<ul><li>Reroll once: <code>2d6ro&lt;=2</code></li>' +
                '<li>Keep or drop: <code>2d20kh1</code> keeps the highest and <code>4d6dl1</code> drops the lowest. Use <code>kl</code> to keep the lowest or <code>dh</code> to drop the highest.</li>' +
                '<li>Set a group minimum: <code>2d6min6</code></li></ul>' +
                '<p>Use modifiers in that order. The limit is 100 dice and 240 characters. Parentheses, multiplication, division, exploding dice, variables and scripts are unsupported.</p>' +
                '<p><strong>Damage types</strong><br>Use braces for separate subtotals, for example <code>{Fire:3d6}+{Piercing:1d6+6}+{Radiant:3d8}</code>. Unmarked parts use the selected Damage type.</p>' +
                '<p>Use full names or shortcuts: F Fire, P Piercing, Po Poison, Ps Psychic, R Radiant, D Divine (custom).</p>' +
                '<p><strong>Resource tracking</strong><br>After a successful roll, LightCore tracks the selected Action, Bonus Action or Reaction. Apply HP, spell slots, feature uses and attack riders yourself.</p></div>' +
                (draft.custom || []).map(customFields).join("") + customFields(draft.newCustom || {}, "new") + "</details></form>";
            const response = await dndbeyondDiceRoller._prompter.prompt("Manage quick list", html, "Save", "Cancel");
            if (!response || owner !== character) return;
            allActions = response.find('[name="all-spells-actions"]').prop("checked") === true;
            const nextHidden = new Set(draft.hidden || []);
            const nextShown = new Set(draft.shown || []);
            entries.forEach(([key], index) => {
                if (response.find(`[name="visible-${index}"]`).prop("checked")) {
                    nextHidden.delete(key); nextShown.add(key);
                } else { nextHidden.add(key); nextShown.delete(key); }
            });
            const nextCategories = {...draft.categories};
            session.spells.forEach((spell,index) => {
                const category = response.find(`[name="category-${index}"]`).val();
                if (wb20QuickCategories.includes(category)) nextCategories[spell.key] = category;
                else delete nextCategories[spell.key];
            });
            const read = index => Object.fromEntries(["name", "cost", "formula", "damageType", "range", "notes"].map(field =>
                [field, String(response.find(`[name="custom-${index}-${field}"]`).val() || "").trim()]));
            const custom = (draft.custom || []).flatMap((item,index) =>
                response.find(`[name="remove-${index}"]`).prop("checked") ? [] : [{...read(index), id:item.id}]);
            const newCustom = read("new");
            if (newCustom.name || newCustom.formula) custom.push({...newCustom, id: crypto.randomUUID()});
            draft = {...draft, hidden:Array.from(nextHidden), shown:Array.from(nextShown), categories:nextCategories, custom};
            if (custom.length > 50 || custom.some(item => !item.name || !wb20QuickFormula(item.formula) ||
                (item.damageType && !wb20QuickDamageTypes.includes(item.damageType)) ||
                !["action","bonusAction","reaction","special"].includes(item.cost))) {
                alertify.warning("Custom lines need a name and supported dice formula (maximum 100 dice, 240 characters). See the formula examples. Maximum 50 custom lines.");
                continue;
            }
            const settings = allActions === initialAllActions ? {} : {"waybeyond20-all-actions": allActions};
            wb20QuickSave({hidden:draft.hidden, shown:draft.shown, categories:draft.categories, custom:draft.custom}, owner, settings);
            if (response.find('[name="refresh-spells"]').prop("checked")) {
                await wb20QuickVisitSpells(() => true);
                if (owner === character) wayBeyond20RefreshCombinedActions();
            }
            return;
        }
    } finally { session.managing = false; }
}
