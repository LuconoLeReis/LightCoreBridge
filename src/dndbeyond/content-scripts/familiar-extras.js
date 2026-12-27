// Use DDB's visible native Extras controls. No private API, credentials or React internals.
const wb20FamiliarExtrasCasts = new WeakMap();
const wb20FamiliarSummonChoices = new WeakMap();
let wb20FamiliarExtrasBusy = false;

function wb20FamiliarNativeText(node) {
    return String(node?.textContent || '').replace(/\s+/g,' ').trim();
}

function wb20FamiliarNativeInput(input, value) {
    if (!input || input.disabled) throw Error('The native familiar field is unavailable.');
    input.focus();
    const prototype=input.tagName==='TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,String(value));
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.dispatchEvent(new Event('change',{bubbles:true}));
    input.blur();
}

async function wb20FamiliarNativeWait(read, current, milliseconds=8000, stage="updating the familiar controls") {
    const until=Date.now()+milliseconds;
    while(current() && Date.now()<until) {
        const value=read();if(value)return value;
        await new Promise(resolve=>setTimeout(resolve,75));
    }
    if(!current())throw Error('Familiar synchronization stopped because the sheet or your selection changed.');
    throw Error('D&D Beyond did not finish ' + stage + '.');
}

function wb20FamiliarNativeButton(root, label) {
    return Array.from(root.querySelectorAll('button,[role="button"]')).find(el=>
        !el.disabled && (el.getAttribute('aria-label')===label || wb20FamiliarNativeText(el)===label));
}

async function wb20FamiliarNativeConfirm(title,message,yesLabel,noLabel) {
    // Share the casting/card prompt queue rather than overlap Alertify's other confirm instance.
    if(typeof wb20FeatureForm==='function')return !!await wb20FeatureForm(title,
        '<p>'+wb20FeatureEscape(message)+'</p>',yesLabel,noLabel);
    return wayBeyond20ConfirmChoice(title,message,yesLabel,noLabel);
}

function wb20FamiliarNativePane(name) {
    return Array.from(document.querySelectorAll('[role="dialog"]')).find(pane=>
        wb20FamiliarNativeText(pane.querySelector('.ct-sidebar__heading')).replace(/\*$/,'')===name &&
        pane.querySelector('img[alt]') && !pane.querySelector('button[aria-label="Show sidebar"]')) || null;
}


async function wb20ConfirmFamiliarInSidebar(pane, name, formName, familiarName, current) {
    const heading = pane.querySelector('.ct-sidebar__heading');
    if (!heading || !current()) return false;
    const question = document.createElement('section');
    question.dataset.wb20FamiliarQuestion = '';
    question.className = 'wb20-familiar-link-confirm';
    question.setAttribute('role', 'group');
    question.setAttribute('aria-label', 'Link existing familiar');
    const message = document.createElement('p');
    message.textContent = `Link ${name} (${formName}) to ${familiarName} in LightCore and update its HP?`;
    question.append(message);
    let answer;
    const addButton = (text, accepted) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ct-theme-button ct-theme-button--interactive ct-theme-button--filled';
        button.textContent = text;
        button.addEventListener('click', () => { answer = accepted; });
        question.append(button);
        return button;
    };
    const confirm = addButton('Link and update', true);
    addButton('Keep separate', false);
    question.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            answer = false;
        }
    });
    (heading.closest(".ct-sidebar__header") || heading).after(question);
    try {
        confirm.focus({preventScroll:true});
        const result = await wb20FamiliarNativeWait(
            () => answer === undefined ? null : {accepted: answer},
            () => current() && question.isConnected && wb20FamiliarNativePane(name) === pane,
            120000,'confirming the familiar link');
        return result.accepted;
    } finally {
        question.remove();
    }
}

async function wb20FamiliarNativeOpen(row,current) {
    const label=row.querySelector('.ct-extra-row__name,.ddbc-extra-name');
    const expectedName=wb20FamiliarNativeText(label).replace(/\*$/,'');
    const existing=wb20FamiliarNativePane(expectedName);
    if(existing)return existing;
    if(!label?.isConnected || !expectedName || !current())throw Error('The selected native familiar is unavailable.');
    (label.querySelector('.ddbc-extra-name') || label).click();
    let revealed=false;
    return wb20FamiliarNativeWait(()=>{
        const pane=wb20FamiliarNativePane(expectedName);
        if(pane)return pane;
        // DDB can render its collapsed shell after handling the row click.
        if(!revealed)revealed=wayBeyond20ShowNativeSheetSidebar();
        return null;
    },current,8000,'opening the selected familiar');
}

async function wb20FamiliarNativeCustomize(pane,current) {
    if(!pane.querySelector('.ct-customize-data-editor__property--name input')) {
        const customize=Array.from(pane.querySelectorAll('*')).find(el=>
            el.children.length===0 && /^Customize\*?$/.test(wb20FamiliarNativeText(el)));
        if(!customize)throw Error('The native familiar Customize control is unavailable.');
        (customize.closest('.ddbc-collapsible__header') || customize).click();
    }
    await wb20FamiliarNativeWait(()=>pane.isConnected && pane.querySelector('.ct-customize-data-editor__property--name input'),
        current,8000,'opening the familiar customization fields');
    return pane;
}

function wb20FamiliarNativeProperty(pane,label) {
    return Array.from(pane.querySelectorAll('.ct-value-editor__property,.ct-customize-data-editor__property'))
        .find(el=>wb20FamiliarNativeText(el.querySelector('.ct-value-editor__property-label,.ct-customize-data-editor__property-label'))===label);
}

async function wb20SyncFamiliarExtras(owner=character, expectedCast=null) {
    const initial=wb20Companions(owner)[0];
    if(wb20FamiliarExtrasBusy || owner!==character || !initial?.base || initial.status!=='present' ||
        expectedCast && initial.castId!==expectedCast){
        console.info('LightCore familiar Extras: skipped',wb20FamiliarExtrasBusy?'busy':owner!==character?'owner changed':!initial?.base?'no form':initial.status!=='present'?'not present':'cast changed');
        if(wb20FamiliarExtrasBusy)alertify.warning('A familiar update is still running. Finish its question before retrying.');
        return false;
    }
    if(!Number.isInteger(initial.hp) || !Number.isInteger(initial.maxHP) || initial.hp<0 || initial.maxHP<1) {
        alertify.warning('Set the familiar HP in its companion card before adding it to Extras. Do not cast again.');return false;
    }
    wb20FamiliarExtrasBusy=true;
    console.info('LightCore familiar Extras: starting');
    let interrupted=false,added=false,ownQuestion=false,enteredExtras=false;
    const stop=event=>{if(event.isTrusted && !(ownQuestion && event.target?.closest('.alertify,[data-wb20-familiar-question]'))){interrupted=true;console.info('LightCore familiar Extras: interrupted by other input');}};
    const current=()=>!interrupted && character===owner && wb20Companions(owner)[0]?.castId===initial.castId &&
        (!enteredExtras || typeof wayBeyond20ActiveCharacterSheetTab!=='function' ||
            wb20FamiliarNativeText(wayBeyond20ActiveCharacterSheetTab()).toLowerCase()==='extras');
    document.addEventListener('pointerdown',stop,true);document.addEventListener('keydown',stop,true);
    try {
        const tab=wayBeyond20CharacterSheetTab('Extras');
        if(!tab)throw Error('The character Extras tab is unavailable.');
        tab.click();
        const extras=await wb20FamiliarNativeWait(()=>document.querySelector('.ct-extras'),current);
        enteredExtras=true;
        const rowName=row=>wb20FamiliarNativeText(row.querySelector('.ddbc-extra-name,.ct-extra-row__name')).replace(/\*$/,'');
        const allRows=()=>Array.from(extras.querySelectorAll('.ct-extra-row'));
        const link=initial.nativeExtra?.baseUrl===initial.base.url ? initial.nativeExtra : null;
        const recovery=initial.nativeExtraAddStarted?.baseUrl===initial.base.url;
        const candidates=allRows().filter(row=>{
            if(rowName(row)===initial.name)return true;
            if(rowName(row)!==initial.base.name)return false;
            const group=row.closest('.ct-content-group,.ddbc-content-group');
            const category=wb20FamiliarNativeText(group?.querySelector('.ct-content-group__header,.ddbc-content-group__header'));
            return recovery || category==='Familiar';
        });
        // An earlier Add may have stopped before D&D Beyond created anything. Only the
        // player can tell a missing creature from a slow one, so ask instead of refusing.
        const addAgain=!link && recovery && !candidates.length;
        if(addAgain) {
            let consent;
            ownQuestion=true;
            console.info('LightCore familiar Extras: confirming retry after interrupted Add');
            try {consent=await wb20FamiliarNativeConfirm('Add familiar to Extras',
                'An earlier update stopped before it finished, and Extras shows no '+initial.base.name+' or '+initial.name+'. Add '+initial.name+' now?',
                'Add familiar','Not now');}
            finally {ownQuestion=false;}
            if(!consent || !current()){
                console.info('LightCore familiar Extras: link not accepted',!consent?'declined':interrupted?'interrupted':owner!==character?'owner changed':wb20Companions(owner)[0]?.castId!==initial.castId?'cast changed':'tab changed');
                return false;
            }
        }
        let row,pane;
        if(link || candidates.length) {
            const matches=link ? allRows().filter(entry=>rowName(entry)===link.name || rowName(entry)===initial.name) : candidates;
            if(matches.length!==1)throw Error('The native familiar could not be identified uniquely. No existing creature was changed.');
            row=matches[0];
            const expectedName=rowName(row);
            pane=await wb20FamiliarNativeOpen(row,current);
            const matchingForm=Array.from(pane.querySelectorAll('img[alt]')).some(img=>img.getAttribute('alt')===initial.base.name);
            if(!matchingForm)throw Error('An existing Extra has this name but a different or unreadable form. It was not changed.');
            // Keep consent inside the native overlay. A separate dialog's outside
            // click dismisses the selected creature before we can edit it.
            pane=await wb20FamiliarNativeCustomize(pane,current);
            const notes=wb20FamiliarNativeProperty(pane,'Notes')?.querySelector('input,textarea');
            if(!link || !notes?.value.includes(link.marker)) {
                ownQuestion=true;
                let consent;
                try {
                    consent=await wb20ConfirmFamiliarInSidebar(pane,expectedName,initial.base.name,initial.name,current);
                } finally {
                    ownQuestion=false;
                }
                if(!consent || !current())return false;
                const matchingRows=allRows().filter(entry=>rowName(entry)===expectedName);
                if(matchingRows.length!==1 || wb20FamiliarNativePane(expectedName)!==pane)
                    throw Error('The selected native familiar changed before linking.');
                row=matchingRows[0];
            }
        } else {
            const manage=wb20FamiliarNativeButton(extras,'Manage Extras');
            if(!manage)throw Error('Manage Extras is unavailable.');
            manage.click();
            // D&D Beyond renders the sidebar shell before its async catalog.
            const {sidebar,category}=await wb20FamiliarNativeWait(()=>{
                const sidebar=Array.from(document.querySelectorAll('[role="dialog"]')).find(el=>
                    Array.from(el.querySelectorAll('h1,h2,[role="heading"]')).some(heading=>wb20FamiliarNativeText(heading)==='Manage Extras'));
                const category=sidebar?.querySelector('#extra-categoryButton,[role="combobox"]');
                return category && !category.disabled && category.getAttribute('aria-disabled')!=='true' ? {sidebar,category} : null;
            },current,20000);
            category.click();
            const familiarChoice=await wb20FamiliarNativeWait(()=>{
                const listId=category.getAttribute('aria-controls');
                const choices=(listId && document.getElementById(listId)) || sidebar.querySelector('[role="menu"]');
                if(!choices)return null;
                return Array.from(choices.querySelectorAll('label,[role="option"]')).find(el=>wb20FamiliarNativeText(el)==='Familiar') ||
                    Array.from(choices.querySelectorAll('*')).find(el=>el.children.length===0 && wb20FamiliarNativeText(el)==='Familiar');
            },current);
            familiarChoice.click();
            const search=await wb20FamiliarNativeWait(()=>sidebar.querySelector('input[placeholder="Name, Type, Subtype, Habitat, Tag, etc."]'),current);
            wb20FamiliarNativeInput(search,initial.base.name);
            const match=await wb20FamiliarNativeWait(()=>{
                const matches=Array.from(sidebar.querySelectorAll('.ddbc-collapsible__header-content')).filter(el=>
                    wb20FamiliarNativeText(el.querySelector('.ddbc-collapsible__heading'))===initial.base.name &&
                    Array.from(el.querySelectorAll('[class*="styles_name"]')).some(source=>wb20FamiliarNativeText(source)===initial.base.source));
                return matches.length===1 ? matches[0] : null;
            },current);
            const before=new Set(allRows());
            const add=wb20FamiliarNativeButton(match,'Add');
            if(!add)throw Error('The chosen familiar cannot be added through native Extras.');
            if(!await wb20SaveFamiliar(owner,{...wb20Companions(owner)[0],nativeExtraAddStarted:{baseUrl:initial.base.url,castId:initial.castId}}))
                throw Error('The pending native Add could not be saved. Nothing was added.');
            if(!current())throw Error('The active familiar changed before native Add.');
            add.click();added=true;
            row=await wb20FamiliarNativeWait(()=>{
                const rows=allRows().filter(r=>!before.has(r) && rowName(r)===initial.base.name);
                return rows.length===1 ? rows[0] : null;
            },current);
            const hide=wb20FamiliarNativeButton(document,'Hide sidebar');hide?.click();
            pane=await wb20FamiliarNativeCustomize(await wb20FamiliarNativeOpen(row,current),current);
        }
        if(!current())throw Error('The active familiar changed before native synchronization.');
        console.info('LightCore familiar Extras: saving native fields');
        const marker=link?.marker || 'LightCore familiar '+initial.castId;
        const notes=wb20FamiliarNativeProperty(pane,'Notes')?.querySelector('input,textarea');
        if(!notes)throw Error('The native familiar Notes field is unavailable.');
        const existingNotes=notes.value || '';
        if(!existingNotes.includes(marker)) {
            wb20FamiliarNativeInput(notes,[existingNotes,marker,initial.appearance?'Appearance: '+initial.appearance:''].filter(Boolean).join(' / '));
            await wb20FamiliarNativeWait(()=>wb20FamiliarNativeProperty(pane,'Notes')?.querySelector('input,textarea')
                ?.value.includes(marker),current,8000,'saving the familiar link marker');
        }
        if(!current())throw Error('The active familiar changed before native synchronization.');
        // Save the link before later edits, so a failed HP write can be retried without adding another Extra.
        if(!await wb20SaveFamiliar(owner,{...wb20Companions(owner)[0],nativeExtra:{name:rowName(row),baseUrl:initial.base.url,marker}}))
            throw Error('The native link could not be saved. No name or HP edit was attempted.');
        if(rowName(row)!==initial.name)
            wb20FamiliarNativeInput(pane.querySelector('.ct-customize-data-editor__property--name input'),initial.name);
        pane=await wb20FamiliarNativeWait(()=>wb20FamiliarNativePane(initial.name),current,8000,'saving the familiar name');
        if(!await wb20SaveFamiliar(owner,{...wb20Companions(owner)[0],nativeExtra:{name:initial.name,baseUrl:initial.base.url,marker}}))
            throw Error('The name was saved but its link update failed. Retry from the companion card.');
        const maxInput=wb20FamiliarNativeProperty(pane,'Max HP')?.querySelector('input[type="number"]');
        const readNativeMax=entry=>Number(wb20FamiliarNativeText(entry.querySelector('.ct-extra-row__hp-value--total')));
        const namedRow=allRows().find(entry=>rowName(entry)===initial.name);
        if(!namedRow || readNativeMax(namedRow)!==initial.maxHP)wb20FamiliarNativeInput(maxInput,initial.maxHP);
        const nativeRow=await wb20FamiliarNativeWait(()=>allRows().find(entry=>rowName(entry)===initial.name &&
            readNativeMax(entry)===initial.maxHP),current,8000,'saving the familiar maximum HP');
        if(Number(wb20FamiliarNativeText(nativeRow.querySelector('.ct-extra-row__hp-value--current')))!==initial.hp) {
            // This record was verified by its saved marker, or was just created by this cast.
            // A resummon must restore the newly rolled HP, not retain old native damage.
            const hitPoints=Array.from(pane.querySelectorAll('.ddbc-collapsible__heading')).find(el=>wb20FamiliarNativeText(el)==='Hit Points');
            if(!pane.querySelector('[data-testid="current-hp-input"]'))hitPoints?.click();
            const input=await wb20FamiliarNativeWait(()=>pane.querySelector('[data-testid="current-hp-input"]'),current);
            wb20FamiliarNativeInput(input,initial.hp);
            await wb20FamiliarNativeWait(()=>allRows().find(r=>rowName(r)===initial.name &&
                Number(wb20FamiliarNativeText(r.querySelector('.ct-extra-row__hp-value--current')))===initial.hp),current);
        }
        const latest=wb20Companions(owner)[0];
        if(!current())throw Error('The active familiar changed before its native link could be saved.');
        if(!await wb20SaveFamiliar(owner,{...latest,nativeExtra:{name:initial.name,baseUrl:initial.base.url,marker},nativeExtraAddStarted:null,nativeExtrasPending:false}))
            throw Error('The native familiar was updated, but its LightCore link could not be saved. Check Extras before retrying.');
        wb20FamiliarNativeButton(document,'Hide sidebar')?.click();
        alertify.success(initial.name+' is in D&D Beyond Extras with '+initial.hp+'/'+initial.maxHP+' HP.');
        console.info('LightCore familiar Extras: complete');
        return true;
    } catch(error) {
        console.warn('LightCore familiar Extras: update did not finish',error?.message || 'unknown error');
        alertify.warning((error?.message || 'The native familiar could not be updated.')+
            (added?' A native creature was added; check Extras before trying again.':'')+' Your summon remains saved. Do not cast again.');
        return false;
    } finally {
        document.removeEventListener('pointerdown',stop,true);document.removeEventListener('keydown',stop,true);
        wb20FamiliarExtrasBusy=false;
    }
}

async function wb20CompleteFamiliarExtras(args) {
    const pending=wb20FamiliarExtrasCasts.get(args);if(!pending)return;
    wb20FamiliarExtrasCasts.delete(args);
    const familiar=wb20Companions(pending.owner)[0];
    if(character!==pending.owner || familiar?.castId!==pending.castId)return;
    await wb20SyncFamiliarExtras(pending.owner,pending.castId);
}

async function wb20SummonSavedFamiliar(profile,owner=character) {
    if(owner!==character || wayBeyond20NativeCastPending)return false;
    const valid=wb20ValidFamiliarProfile(profile);if(!valid)return false;
    wb20FamiliarSummonChoices.set(owner,valid);
    wayBeyond20NativeCastPending=true;
    try {
        const tab=wayBeyond20CharacterSheetTab('Spells');if(!tab)throw Error('The Spells tab is unavailable.');
        tab.click();
        const current=()=>character===owner;
        const rows=await wb20FamiliarNativeWait(()=>{
            const rows=Array.from(document.querySelectorAll('.ct-spells-spell,.ddbc-spells-spell')).filter(row=>
                /^Find Familiar$/i.test(wayBeyond20NativeSpellIdentity(row)?.name || ''));
            return rows.length ? rows : null;
        },current);
        const uses=rows.filter(row=>Array.from(row.querySelectorAll('button')).some(b=>/^Use$/i.test(b.textContent.trim()) && !b.disabled));
        const slots=rows.filter(row=>wayBeyond20NativeSpellIdentity(row)?.level===1 &&
            Array.from(row.querySelectorAll('button')).some(b=>/^Cast$/i.test(b.textContent.trim()) && !b.disabled));
        const chosen=uses.length===1 ? uses[0] : slots.length===1 ? slots[0] : null;
        if(!chosen)throw Error('Choose a Find Familiar casting option on the Spells tab. No use was spent.');
        await wayBeyond20RunNativeSpellCast(chosen,uses.length===1?'use':'cast');
        return true;
    } catch(error) {alertify.warning(error.message);return false;}
    finally {wb20FamiliarSummonChoices.delete(owner);wayBeyond20NativeCastPending=false;}
}
