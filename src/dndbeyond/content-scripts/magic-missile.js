// One cast, one resource transaction. Target names are labels, not native HP writes.
const wb20MissileDialogs = new WeakSet();

function wb20SpellDisplayName(root) {
    const label=root?.querySelector('.ct-sidebar__heading .ct-spell-name,.ct-sidebar__heading .ddbc-spell-name,.ct-sidebar__heading span[class*="styles_spellName"],.ct-spell-name,.ddbc-spell-name,span[class*="styles_spellName"]');
    if(!label)return '';
    return Array.from(label.childNodes).filter(node=>node.nodeType===3).map(node=>node.textContent).join('').trim() || label.textContent.replace(/\*+$/,'').trim();
}

function wb20SpellSource(root) {
    if(root?.matches?.('.ct-spells-spell,.ddbc-spells-spell'))return root.querySelector('[class*="styles_itemName"]')?.textContent.trim() || root.querySelector('.ct-spells-spell__meta,.ddbc-spells-spell__meta')?.textContent.trim() || '';
    const header=root?.querySelector('.ct-sidebar__header');
    return header?.querySelector('.ct-sidebar__header-parent,:scope > div:not(.ct-sidebar__header-primary)')?.textContent.trim() || document.querySelector('.ct-sidebar__header-parent')?.textContent.trim() || '';
}

function wb20SpellRuleIdentity(name,description) {
    const display=String(name || '').replace(/\*+$/,'').trim();
    if(display==='Magic Missile')return 'Magic Missile';
    // The native rules remain the same when the player changes the display name.
    // Match the complete mechanical signature, never a nickname or player Notes.
    const text=String(description || '').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
    return /\bthree (?:glowing )?darts of magical force\b/i.test(text) &&
        /\beach dart (?:hits|strikes) a creature\b/i.test(text) &&
        /\ba dart deals 1d4\s*\+\s*1 force damage\b/i.test(text) &&
        /\bdarts all strike simultaneously\b/i.test(text) &&
        /\bone more dart for each (?:spell )?slot level above 1(?:st)?\b/i.test(text) ? 'Magic Missile' : null;
}

function wb20MissilePane() {
    const pane=document.querySelector('.ct-spell-pane');
    return pane && wb20SpellRuleIdentity(wb20SpellDisplayName(pane) || wb20SpellDisplayName(document),pane.querySelector('.ct-spell-detail__description')?.textContent)==='Magic Missile';
}

function wb20MissileChargeOptions(owner,name,source) {
    if(owner!==character)return [];
    return Array.from(document.querySelectorAll('.ct-spells-spell,.ddbc-spells-spell')).flatMap(row=>{
        const identity=wayBeyond20NativeSpellIdentity(row);
        if(!identity || identity.name!==name || identity.source!==source)return [];
        const count=row.querySelector('.ct-spells-spell__notes,.ddbc-spells-spell__notes')?.textContent.match(/\bCharges?\s*\(\s*(\d+)\s*\/\s*(\d+)\s*\)/i);
        const remaining=count && Number(count[1])<=Number(count[2]) ? Number(count[1]) : null;
        return Array.from(row.querySelectorAll('.ct-spells-spell__action button,.ddbc-spells-spell__action button')).flatMap(button=>{
            const action=button.textContent.trim().toLowerCase(), match=action.match(/(\d+)\s*c$/i);
            return match && identity.level>=1 && identity.level<=9 ? [{level:identity.level,charges:Number(match[1]),remaining,action,identity,disabled:button.disabled || button.getAttribute('aria-disabled')==='true'}] : [];
        });
    });
}

function wb20MissileCount(level) {
    return Number.isInteger(level) && level >= 1 && level <= 9 ? level + 2 : null;
}

function wb20MissileSplit(total, count) {
    if (!Number.isInteger(total) || total < 3 || total > 11 ||
        !Number.isInteger(count) || count < 1 || count > total) return [];
    return Array.from({length:count}, (_, i) => Math.floor(total/count) + (i < total%count ? 1 : 0));
}

function wb20MissileAllocation(level, groups) {
    const total=wb20MissileCount(level);
    if (!total || !Array.isArray(groups) || !groups.length || groups.length>total) return null;
    const safe=groups.map((group, i)=>({
        name:String(group.name || '').trim().slice(0,100) || `Target ${i+1}`,
        missiles:Number(group.missiles)
    }));
    if (safe.some(group=>!Number.isInteger(group.missiles) || group.missiles<1 || group.missiles>total) ||
        safe.reduce((sum,group)=>sum+group.missiles,0)!==total) return null;
    return {level,total,groups:safe};
}

function wb20MissileApply(args, plan) {
    const allocation=wb20MissileAllocation(plan.level,plan.groups);
    if (!allocation) return false;
    const index=(args['damage-types'] || []).findIndex(type=>/^force$/i.test(type));
    // Never silently replace an unfamiliar native formula or lose a separate rider.
    if (index<0 || !/^1d4\s*\+\s*1$/i.test(String(args.damages?.[index] || '').trim())) return false;
    const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const labels=allocation.groups.map(group=>`Force: ${escape(group.name)} (${group.missiles} missile${group.missiles===1?'':'s'})`);
    args.damages.splice(index,1,...allocation.groups.map(group=>`${group.missiles}d4+${group.missiles}`));
    args['damage-types'].splice(index,1,...labels);
    args.rollAttack=false; args.rollDamage=true; args.rollCritical=false;
    args.advantage=RollType.NORMAL;
    args['critical-damages']=[]; args['critical-damage-types']=[];
    args['waybeyond20-magic-missile']={...allocation,damageOffset:index,rule:'magic-missile'};
    args['cast-at']=`${allocation.level}${['th','st','nd','rd'][allocation.level%10] || 'th'}`;
    return true;
}

function wb20CastMissilesFromList({name, source, level, description = "", range = "", current, nativeCast, mode = "slot"}) {
    return execute("ct-spell-pane", {
        nativeCast: nativeCast ?? false,
        selectedSpellSlot: level,
        spellData: {
            identity: {name, source, level},
            description,
            properties: {"Casting Time": "1 Action", "Range/Area": range, Components: "V/S", Duration: "Instantaneous"},
            damages: [{amount: "1d4+1", type: "Force"}],
            healing: [],
            tempHP: [],
            school: "1st Level Evocation",
            ritual: false,
            missileCast: {current, mode}
        }
    });
}

function wb20MissileActionSlots(owner, level = null, expectedAvailable = null) {
    const characterId = String(owner._id || "");
    if (!/^\d+$/.test(characterId) || owner !== character) return Promise.resolve(null);
    return new Promise(resolve => {
        const requestId = `magic-missile-slot-${Date.now()}-${Math.random()}`;
        const finish = result => {
            clearTimeout(timeout);
            document.removeEventListener(...listener);
            resolve(owner === character ? result : null);
        };
        const listener = addCustomEventListener("WayBeyond20ActionSpellSlotsResult", (id, result) => {
            if (id === requestId) finish(result);
        });
        const timeout = setTimeout(() => finish(null), 2500);
        sendCustomEvent("WayBeyond20ActionSpellSlots", [requestId, characterId, level, expectedAvailable]);
    });
}

async function wb20MissilePrepare({name, source, level, nativeCast, display, damageOnly, description, listCast}) {
    if (wb20SpellRuleIdentity(name,description)!=='Magic Missile' || display || damageOnly) return undefined;
    const owner=character, turn=wayBeyond20AttackActivationTurnKey();
    const originalLevel=document.querySelector('.ct-spell-caster__casting-level-current')?.textContent || '';
    const current=()=>owner===character && turn===wayBeyond20AttackActivationTurnKey() && (listCast ? listCast.current() :
        (wb20SpellDisplayName(document.querySelector('.ct-spell-pane')) || wb20SpellDisplayName(document))===name &&
        wb20SpellSource(document.querySelector('.ct-spell-pane'))===source &&
        (document.querySelector('.ct-spell-caster__casting-level-current')?.textContent || '')===originalLevel);
    if (wb20MissileDialogs.has(owner)) return null;
    wb20MissileDialogs.add(owner);
    const esc=wayBeyond20EscapeFollowupText;
    const paneUse=/^use$/i.test(document.querySelector('.ct-spell-caster__casting-action > button,.ddbc-spell-caster__casting-action > button')?.textContent.trim() || '');
    const chargeControl=document.querySelector('.ct-spell-caster__casting-action-count--limited-use');
    const paneCharge = chargeControl && /charge/i.test(chargeControl.parentElement.textContent) &&
        (wb20SpellDisplayName(document.querySelector('.ct-spell-pane')) || wb20SpellDisplayName(document))===name &&
        wb20SpellSource(document.querySelector('.ct-spell-pane'))===source ? chargeControl : null;
    const chargeMode=listCast ? listCast.mode === 'charges' : !!paneCharge;
    const chargeAvailable=chargeMode && /^\d+$/.test(paneCharge?.textContent.trim() || '') ? Number(paneCharge.textContent.trim()) : null;
    let chargeOptions=[];
    const free=listCast ? listCast.mode === "free" : paneUse;
    let selected=Math.min(9,Math.max(1,level || 1)), groups=[{name:'',missiles:wb20MissileCount(selected)}];
    const pools=[];
    const readActionPools = async () => {
        if (!listCast) return [];
        const result = await wb20MissileActionSlots(owner);
        return Array.isArray(result) ? result : [];
    };
    try {
        // Reuse the bounded native-tab visit to distinguish empty from unavailable counters.
        if (!listCast && typeof wb20QuickVisitSpells==='function') await wb20QuickVisitSpells(async()=>{
            for(let n=1;n<=9;n++) pools[n]=wayBeyond20SpellSlotState(n);
            if(chargeMode)chargeOptions=wb20MissileChargeOptions(owner,name,source);
        });
        else {
            for(let n=1;n<=9;n++) pools[n]=wayBeyond20SpellSlotState(n);
            if(chargeMode)chargeOptions=wb20MissileChargeOptions(owner,name,source);
            if(!pools.some(Boolean)){
                for(const pool of await readActionPools()) pools[pool.level]=pool;
            }
        }
        if (!current()) return null;
        let freeChosen=free;
        for (;;) {
            const total=wb20MissileCount(selected);
            const options=chargeMode ? (chargeOptions.length?chargeOptions:[{level:selected,charges:selected}]).map(option=>{
                const remaining=option.remaining ?? chargeAvailable;
                return `<option value="${option.level}"${option.level===selected?' selected':''}>Level ${option.level}: ${option.level+2} missiles (${option.charges} ${option.charges===1?'charge':'charges'}; ${remaining===null?'remaining unknown':remaining+' left'})</option>`;
            }) : Array.from({length:9},(_,i)=>{
                const n=i+1, count=pools[n]?.available;
                return `<option value="${n}"${n===selected&&!freeChosen?' selected':''}>Level ${n}: ${n+2} missiles (${count===undefined?'slots unknown':count+' slots left'})</option>`;
            });
            if(free)options.unshift(`<option value="free"${freeChosen?' selected':''}>Feature/free use: ${wb20MissileCount(level)} missiles</option>`);
            const rows=()=>groups.map((group,i)=>`<div class="wb20-missile-target" data-index="${i}"><label>Target ${i+1}<input name="target-${i}" maxlength="100" placeholder="Target name (optional)" value="${esc(group.name)}"></label><label>Missiles<input name="missiles-${i}" type="number" min="1" max="${total}" value="${group.missiles}"></label></div>`).join('');
            const html=`<form class="wb20-missile-form"><label>Cast using<select name="slot">${options.join('')}</select></label><p class="wb20-missile-count">${total} missiles available</p><label>Number of targets<select name="targets">${Array.from({length:total},(_,i)=>`<option value="${i+1}"${i+1===groups.length?' selected':''}>${i+1}</option>`).join('')}</select></label><p>Choose targets, then adjust the missile counts. Target names are optional labels; resolve range, visibility and defenses with the DM.</p><div class="wb20-missile-targets">${rows()}</div><p><button type="button" data-missile-preset="one">All on one target</button> <button type="button" data-missile-preset="even">Split evenly</button></p><p class="wb20-missile-remaining" aria-live="polite">All missiles assigned.</p><p>Each missile rolls 1d4 + 1 Force damage. Results show a subtotal for each target and a combined total. No attack roll.</p></form>`;
            const readGroups=form=>Array.from(form.querySelectorAll('.wb20-missile-target')).map((row,i)=>({name:row.querySelector(`[name="target-${i}"]`).value,missiles:Number(row.querySelector(`[name="missiles-${i}"]`).value)}));
            const update=event=>{
                const form=event.target.closest('.wb20-missile-form');if(!form)return;
                const slot=form.querySelector('[name="slot"]').value;
                const next=slot==='free'?level:Number(slot), count=wb20MissileCount(next);if(!count)return;
                const previous=readGroups(form), targetSelect=form.querySelector('[name="targets"]');
                if(event.target.name==='slot'){
                    targetSelect.innerHTML=Array.from({length:count},(_,i)=>`<option value="${i+1}">${i+1}</option>`).join('');
                    targetSelect.value=String(Math.min(count,previous.length));
                }
                const preset=event.target.closest('[data-missile-preset]');
                if(preset)event.preventDefault();
                if(event.target.name==='slot' || event.target.name==='targets' || preset){
                    if(preset?.dataset.missilePreset==='one')targetSelect.value='1';
                    const split=wb20MissileSplit(count,Number(targetSelect.value));
                    form.querySelector('.wb20-missile-targets').innerHTML=split.map((missiles,i)=>`<div class="wb20-missile-target" data-index="${i}"><label>Target ${i+1}<input name="target-${i}" maxlength="100" placeholder="Target name (optional)" value="${esc(previous[i]?.name || '')}"></label><label>Missiles<input name="missiles-${i}" type="number" min="1" max="${count}" value="${missiles}"></label></div>`).join('');
                }
                form.querySelector('.wb20-missile-count').textContent=`${count} missiles available`;
                const remaining=count-readGroups(form).reduce((sum,g)=>sum+g.missiles,0);
                form.querySelector('.wb20-missile-remaining').textContent=remaining===0?'All missiles assigned.':remaining>0?`${remaining} missile${remaining===1?'':'s'} still to assign`:`${-remaining} too many missiles assigned`;
            };
            let form;
            document.addEventListener('change',update,true);document.addEventListener('input',update,true);document.addEventListener('click',update,true);
            try{form=await dndbeyondDiceRoller._prompter.prompt('Magic Missile: assign missiles',html,'Cast','Cancel');}
            finally{document.removeEventListener('change',update,true);document.removeEventListener('input',update,true);document.removeEventListener('click',update,true);}
            if(!form || !current())return null;
            const node=form[0] || form.get?.(0);if(!node)return null;
            const value=node.querySelector('[name="slot"]').value;
            freeChosen=free&&value==='free';selected=freeChosen?level:Number(value);groups=readGroups(node);
            const allocation=wb20MissileAllocation(selected,groups);
            if(!allocation){alertify.warning('Assign every missile, with at least one per target. Nothing has been cast.');continue;}
            const chargeChoice=chargeOptions.find(option=>option.level===selected);
            const nativeState = chargeMode || freeChosen ? null : wayBeyond20SpellSlotState(selected);
            const actionState = !nativeState && !chargeMode && !freeChosen
                ? (await readActionPools()).find(pool => pool.level === selected) : null;
            if (!current()) return null;
            const state=chargeMode ? {available:chargeAvailable} : nativeState || actionState || (!listCast ? pools[selected] : null);
            const remaining=chargeChoice?.remaining ?? chargeAvailable;
            const chargeUnverified=chargeMode && (!chargeChoice || chargeChoice.disabled ||
                (remaining!==null && remaining<chargeChoice.charges) || (!listCast && remaining===null));
            if(chargeUnverified || (!chargeMode && !freeChosen && (!state || state.available===0))){
                const message = chargeMode
                    ? 'LightCore cannot verify the item charges. If you cast, check and record the charges manually.'
                    : state
                        ? `You have no level ${selected} slots left. Cast only if a rule or your DM allows it. LightCore will spend no slot.`
                        : `LightCore cannot see your level ${selected} slots. If you cast, mark one level ${selected} slot on D&D Beyond afterward.`;
                const proceed = await dndbeyondDiceRoller._prompter.prompt('Magic Missile: check resources',
                    `<form class="wb20-missile-resource-warning"><p>${esc(message)}</p></form>`,
                    chargeMode || !state ? 'Cast and mark manually' : 'Cast anyway', 'Cancel');
                if (!proceed || !current()) return null;
            }
            let paid;
            const freeCommit=typeof nativeCast==='function'?nativeCast:()=>{
                if(owner===character)alertify.warning('Magic Missile was sent as a feature/free use. Check that use counter manually; no spell slot was spent.');
            };
            const commit=chargeMode?()=>paid ||= (async()=>{
                if(owner!==character)return;
                if(chargeUnverified){alertify.warning('Magic Missile was sent from the item; check its charges manually. No spell slot was spent.');return;}
                const chargeBalance=()=>{
                    const values=wb20MissileChargeOptions(owner,name,source)
                        .map(option=>option.remaining).filter(Number.isInteger);
                    return values.length && values.every(value=>value===values[0]) ? values[0] : null;
                };
                const pay=async()=>{
                    const live=wb20MissileChargeOptions(owner,name,source).filter(option=>option.level===selected && option.charges===chargeChoice.charges && !option.disabled);
                    if(live.length!==1){alertify.warning('Magic Missile was sent, but its item charge control changed. Check charges manually; do not cast again.');return;}
                    const counter=live[0].remaining ?? (paneCharge?.isConnected ? paneCharge.textContent.trim() : null);
                    if(counter && /^\d+$/.test(counter) && Number(counter)<chargeChoice.charges){alertify.warning('Magic Missile was sent, but the item charges changed before payment. Check charges manually; no spell slot was spent.');return;}
                    const before=chargeBalance() ?? (counter !== null && /^\d+$/.test(counter) ? Number(counter) : null);
                    wayBeyond20CommitNativeSpellCast(owner,live[0].identity,live[0].action)();
                    if (before !== null) {
                        const expected=before-chargeChoice.charges;
                        for(let attempt=0;attempt<12 && owner===character;attempt++) {
                            const observed=chargeBalance() ?? (paneCharge?.isConnected && /^\d+$/.test(paneCharge.textContent.trim())
                                ? Number(paneCharge.textContent.trim()) : null);
                            if(observed===expected)return;
                            if(observed!==null && observed!==before)break;
                            await new Promise(resolve=>setTimeout(resolve,100));
                        }
                    }
                    if(owner===character)alertify.warning('Magic Missile rolled, but its item charge spend could not be verified. Check the item counter before retrying.');
                };
                if(!listCast && typeof wb20QuickVisitSpells==='function'){
                    const result=await wb20QuickVisitSpells(async()=>{await pay();return true;});
                    if(!result && owner===character)alertify.warning('Magic Missile was sent; check item charges manually. No spell slot was spent.');
                }else await pay();
            })():freeChosen?freeCommit:()=>paid ||= (async()=>{
                if(owner!==character)return;
                if(!state || state.available===0){alertify.warning('Magic Missile was sent; check its slot payment manually. No automatic slot payment was made.');return;}
                let success=false;
                try {
                    success = actionState
                        ? await wb20MissileActionSlots(owner, selected, actionState.available) === true
                        : await wayBeyond20SpendSpellSlot(selected,{owner,allowTabSwitch:!listCast});
                } catch(error) {
                    console.warn('LightCore: Magic Missile slot payment could not be verified',error);
                }
                if(!success)alertify.warning('Magic Missile was sent, but slot payment was not verified. Check the counter; do not cast again to retry payment.');
            })();
            return {...allocation,current,commit,slotAvailable:!chargeMode && !freeChosen && (state?.available > 0)};
        }
    } finally{wb20MissileDialogs.delete(owner);}
}
