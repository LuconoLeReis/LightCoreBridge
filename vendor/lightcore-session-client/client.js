/* Browser-safe authenticated session synchronization. Ian owns this module.
 * No Node imports, cookies, bot credentials, native rolls or resource writes.
 * storage.transact(key, mutate) must atomically commit mutate(old)->{next,value},
 * then resolve value. mutate is synchronous; network never runs inside it.
 */
(function(root,factory){
    const api=factory();
    if(typeof module==='object' && module.exports)module.exports=api;
    else root.LightCoreSessionClient=api;
})(typeof globalThis==='object'?globalThis:this,function(){
    'use strict';
    const ID=/^[a-z0-9._:-]{1,160}$/i, CURSOR=/^(0|[1-9]\d{0,31})$/;
    const SECRET=new Set(['token','accesstoken','refreshtoken','authorization','cookie','cookies','password',
        'clientsecret','discordsecret','apikey','webhookurl','settings','rawhtml','sourcetext']);
    const terminal=new Set(['synced','rejected','superseded']);
    const credentialLocks=new WeakMap();
    const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
    const clone=value=>JSON.parse(JSON.stringify(value));
    function error(code){const e=new Error(code);e.code=code;return e;}
    function canonical(value,depth=0,budget={n:0}){
        if(depth>24 || ++budget.n>12000)throw error('PAYLOAD_TOO_COMPLEX');
        if(value===null || ['string','boolean'].includes(typeof value))return value;
        if(typeof value==='number' && Number.isFinite(value))return value;
        if(Array.isArray(value))return value.map(x=>canonical(x,depth+1,budget));
        if(!value || typeof value!=='object' || ![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw error('INVALID_JSON');
        const out=Object.create(null);
        for(const key of Object.keys(value).sort()){
            if(['__proto__','prototype','constructor'].includes(key) || SECRET.has(key.toLowerCase()))throw error('FORBIDDEN_FIELD');
            if(value[key]!==undefined)out[key]=canonical(value[key],depth+1,budget);
        }
        return out;
    }
    const text=value=>JSON.stringify(canonical(value));
    const base64url=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
    async function digest(value){return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))));}
    async function createBinding(){
        const verifier=base64url(crypto.getRandomValues(new Uint8Array(32)));
        return {verifier,challenge:await digest(verifier),method:'S256'};
    }
    const sameIdentity=(a,b)=>a && b && ['profileId','connectionId','sessionId','emitterId','role','authority'].every(k=>a[k]===b[k]);
    function checkedIdentity(value){
        if(!value || !['profileId','connectionId','sessionId','emitterId'].every(k=>typeof value[k]==='string' && ID.test(value[k])))throw error('NOT_CONNECTED');
        return {profileId:value.profileId,connectionId:value.connectionId,sessionId:value.sessionId,emitterId:value.emitterId,authority:value.authority,
            role:value.role==='gm'?'gm':'player'};
    }
    async function bounded(fn,ms){
        const controller=new AbortController();let timer;
        try{return await Promise.race([Promise.resolve().then(()=>fn(controller.signal)),new Promise((_,reject)=>{
            timer=setTimeout(()=>{controller.abort();reject(error('SYNC_TIMEOUT'));},ms);
        })]);}finally{clearTimeout(timer);}
    }
    function createClient({storage,transport,getIdentity,reduce=(state)=>state,now=Date.now,
        timeoutMs=3000,maxPending=500,maxRecords=50000,maxBatch=20,onStatus=()=>{}}){
        if(typeof storage?.transact!=='function' || typeof transport?.submit!=='function' || typeof getIdentity!=='function' ||
            typeof reduce!=='function' || !Number.isInteger(timeoutMs) || timeoutMs<1 || timeoutMs>30000 ||
            !Number.isInteger(maxPending) || maxPending<1 || !Number.isInteger(maxRecords) || maxRecords<maxPending ||
            !Number.isInteger(maxBatch) || maxBatch<1 || maxBatch>100)throw error('INVALID_CLIENT');
        const running=new Map(),worker=crypto.randomUUID();
        const key=i=>'lcb.session.v1:'+encodeURIComponent(i.authority || 'local-fixture')+':'+i.connectionId+':'+i.sessionId+':'+i.role;
        async function identity(){return checkedIdentity(await getIdentity());}
        async function edit(i,mutate){
            return storage.transact(key(i),old=>{
                const state=old?clone(old):{v:1,identity:i,seq:0,queue:[],cursor:'0',seen:{},shared:{}};
                if(state.v!==1 || !sameIdentity(state.identity,i))throw error('STORAGE_IDENTITY_MISMATCH');
                const value=mutate(state);
                return {next:state,value};
            });
        }
        async function assertCurrent(i){if(!sameIdentity(i,await identity()))throw error('ACCOUNT_CHANGED');}
        function notice(status,code){try{onStatus({status,code});}catch(_){} }
        async function enqueue(envelope,lane='session'){
            const i=await identity();
            if(!ID.test(lane) || !envelope || envelope.sessionId!==i.sessionId || !ID.test(envelope.eventId || '') ||
                envelope.schemaVersion!==1 || typeof envelope.kind!=='string' || !['party','gm'].includes(envelope.audience?.kind))throw error('INVALID_EVENT');
            if(i.role!=='gm' && envelope.audience.kind==='gm')throw error('PRIVATE_AUDIENCE_NOT_GRANTED');
            const body=text(envelope);
            if(new TextEncoder().encode(body).byteLength>65536)throw error('EVENT_TOO_LARGE');
            const hash=await digest(body);
            await assertCurrent(i);
            const result=await edit(i,s=>{
                const old=s.queue.find(r=>r.eventId===envelope.eventId && r.lane===lane);
                if(old){if(old.hash!==hash)throw error('CHANGED_DUPLICATE');return {duplicate:true,state:old.state};}
                if(s.queue.filter(r=>!terminal.has(r.state)).length>=maxPending || s.queue.length>=maxRecords)throw error('OUTBOX_FULL');
                s.queue.push({seq:++s.seq,lane,eventId:envelope.eventId,hash,envelope:JSON.parse(body),state:'queued',
                    attempts:0,nextAt:0,leaseUntil:0,claim:null,receipt:null});
                return {duplicate:false,state:'queued'};
            });
            notice('pending');return result;
        }
        function receipt(raw,job,i){
            if(!raw || raw.eventId!==job.eventId || raw.sessionId!==i.sessionId || raw.emitterId!==i.emitterId)throw error('UNMATCHED_RECEIPT');
            if(raw.retryable===true){const e=error('SERVICE_BACKPRESSURE');e.retryAfterMs=Number.isFinite(raw.retryAfterMs)?raw.retryAfterMs:3000;throw e;}
            if(raw.status==='rejected')return {state:'rejected',code:'EVENT_REJECTED',receipt:{eventId:job.eventId,status:'rejected'}};
            if(!['pending','duplicate'].includes(raw.status) || !['pending','unknown','failed','synced','superseded'].includes(raw.delivery) ||
                !(raw.cursor===null || typeof raw.cursor==='string' && CURSOR.test(raw.cursor) && raw.cursor!=='0'))throw error('INVALID_RECEIPT');
            if(job.receipt?.cursor && raw.cursor!==job.receipt.cursor)throw error('CHANGED_RECEIPT');
            if(raw.delivery==='synced' && raw.cursor===null)throw error('INVALID_RECEIPT');
            return {state:raw.delivery==='synced'?'synced':raw.delivery==='superseded'?'superseded':raw.delivery==='failed'?'blocked':'accepted',
                code:raw.delivery==='failed'?'DESTINATION_REJECTED':null,
                receipt:{eventId:job.eventId,status:raw.status,delivery:raw.delivery,cursor:raw.cursor}};
        }
        async function settle(i,job,result){return edit(i,s=>{
            const row=s.queue.find(r=>r.seq===job.seq);
            if(!row || row.claim!==job.claim)return false;
            Object.assign(row,result,{claim:null,leaseUntil:0});
            if(['synced','superseded'].includes(row.state))row.envelope=null; // retain hash/receipt for duplicate detection
            return true;
        });}
        async function claim(i,lane){return edit(i,s=>{
            for(const row of s.queue)if(row.state==='sending' && row.leaseUntil<=now()){
                row.state='retry';row.claim=null;row.code='WORKER_RESTARTED';
            }
            const row=s.queue.find(r=>r.lane===lane && !['synced','accepted','rejected','superseded'].includes(r.state));
            if(!row || !['queued','retry'].includes(row.state) || row.nextAt>now())return null;
            Object.assign(row,{state:'sending',claim:worker+':'+crypto.randomUUID(),leaseUntil:now()+Math.max(30000,timeoutMs*3),attempts:row.attempts+1});
            return clone(row);
        });}
        async function sendLane(i,lane,deadline){
            await assertCurrent(i);
            for(let n=0;n<maxBatch;n++){
                if(now()>=deadline)break;
                const job=await claim(i,lane);if(!job)break;
                try{
                    await assertCurrent(i);
                    const raw=await bounded(signal=>transport.submit(job.envelope,{identity:i,signal}),Math.max(1,Math.min(timeoutMs,deadline-now())));
                    await assertCurrent(i);await settle(i,job,receipt(raw,job,i));
                }catch(e){
                    const wait=Number.isFinite(e.retryAfterMs)?Math.max(0,e.retryAfterMs):Math.min(60000,1000*2**Math.min(job.attempts-1,6));
                    const rejected=e.status>=400 && e.status<500 && ![401,403,429].includes(e.status);
                    const code=['NOT_CONNECTED','ACCOUNT_CHANGED'].includes(e.code)?e.code:e.status===401||e.status===403?'AUTH_REQUIRED':rejected?'SERVICE_REJECTED':'DELIVERY_UNCONFIRMED';
                    await settle(i,job,{state:code==='AUTH_REQUIRED'?'blocked':rejected?'rejected':'retry',code,nextAt:now()+wait});
                    notice(code==='AUTH_REQUIRED'?'sign-in-required':'pending',code);break;
                }
            }
        }
        async function flush(lane='session',{budgetMs=timeoutMs*maxBatch+50}={}){
            const i=await identity(),id=key(i)+':'+lane;
            if(running.has(id))return running.get(id);
            const p=sendLane(i,lane,now()+Math.max(1,budgetMs)).finally(()=>running.delete(id));running.set(id,p);return p;
        }
        async function checkReceipts({budgetMs=timeoutMs*maxBatch+50}={}){
            const i=await identity();if(typeof transport.receipt!=='function')return;
            const deadline=now()+Math.max(1,budgetMs);
            const jobs=await edit(i,s=>s.queue.filter(r=>['accepted','blocked'].includes(r.state) && r.receipt).slice(0,maxBatch).map(clone));
            for(const job of jobs){
                if(now()>=deadline)break;
                try{
                    await assertCurrent(i);
                    const raw=await bounded(signal=>transport.receipt({eventId:job.eventId},{identity:i,signal}),Math.max(1,Math.min(timeoutMs,deadline-now())));
                    const result=receipt(raw,job,i);await assertCurrent(i);
                    await edit(i,s=>{const row=s.queue.find(r=>r.seq===job.seq);
                        if(row && ['accepted','blocked'].includes(row.state) && text(row.receipt)===text(job.receipt)){
                            Object.assign(row,result);if(['synced','superseded'].includes(row.state))row.envelope=null;
                        }});
                }catch(_){} // Keep durable intake. A failed receipt lookup must never re-submit a performed action.
            }
        }
        async function catchUp(){
            const i=await identity();if(typeof transport.catchUp!=='function')return {applied:0};
            const before=await edit(i,s=>s.cursor);
            const page=await bounded(signal=>transport.catchUp({after:before,limit:100},{identity:i,signal}),timeoutMs);
            await assertCurrent(i);
            if(!page || page.sessionId!==i.sessionId || !Array.isArray(page.events) || page.events.length>100 ||
                typeof page.nextCursor!=='string' || !CURSOR.test(page.nextCursor) || BigInt(page.nextCursor)<BigInt(before))throw error('INVALID_CATCHUP');
            const prepared=[];
            let prior=BigInt(before);
            for(const raw of page.events){
                const event=canonical(raw),encoded=text(event);
                if(new TextEncoder().encode(encoded).byteLength>65536 || typeof event.cursor!=='string' || !CURSOR.test(event.cursor) ||
                    BigInt(event.cursor)<=prior || !ID.test(event.eventId || '') || !ID.test(event.emitterId || ''))throw error('INVALID_CATCHUP');
                const aud=typeof event.audience==='string'?event.audience:event.audience?.kind;
                if(!['party','gm'].includes(aud) || i.role!=='gm' && aud==='gm')throw error('PRIVATE_CATCHUP');
                prior=BigInt(event.cursor);
                const stable={...event};delete stable.cursor;
                prepared.push({event,hash:await digest(text(stable)),eventKey:JSON.stringify([event.emitterId,event.eventId])});
            }
            await assertCurrent(i);
            return edit(i,s=>{
                if(s.cursor!==before)return {applied:0,stale:true};
                let cursor=BigInt(before),applied=0;
                for(const {event,hash,eventKey} of prepared){
                    cursor=BigInt(event.cursor);
                    if(own(s.seen,eventKey)){
                        if(s.seen[eventKey]!==hash)throw error('CHANGED_CANONICAL_EVENT');
                    }else{
                        if(Object.keys(s.seen).length>=maxRecords)throw error('CATCHUP_FULL');
                        // Synchronous pure projection only. Persist projection + dedupe + cursor in one transaction.
                        s.shared=reduce(s.shared,event);s.seen[eventKey]=hash;applied++;
                    }
                }
                if(BigInt(page.nextCursor)<cursor)throw error('INVALID_CATCHUP_CURSOR');
                s.cursor=page.nextCursor;
                return {applied,more:page.more===true};
            });
        }
        async function resumeAuthentication(){
            const i=await identity();return edit(i,s=>{
                let count=0;
                for(const row of s.queue)if(row.state==='blocked' && row.code==='AUTH_REQUIRED' && !row.receipt){
                    Object.assign(row,{state:'retry',nextAt:0,code:null});count++;
                }
                return {resumed:count};
            });
        }
        async function inspect(){const i=await identity();return edit(i,s=>({cursor:s.cursor,shared:clone(s.shared),
            queue:s.queue.map(r=>({eventId:r.eventId,lane:r.lane,state:r.state,attempts:r.attempts,nextAt:r.nextAt,leaseUntil:r.leaseUntil,code:r.code || null}))}));}
        return {enqueue,flush,checkReceipts,catchUp,inspect,resumeAuthentication};
    }
    // Authenticated lcs-http-v1 facade. Runs only in the trusted extension worker.
    function create({baseUrl,fetch:fetchImpl=globalThis.fetch,store,credentials,clock={now:Date.now},
        returnUri,reduce=(state,event)=>({...state,lastEvent:event}),timeoutMs=3000,allowLoopback=false,log=()=>{}}){
        if(typeof store?.transact!=='function' || !['get','set','clear'].every(k=>typeof credentials?.[k]==='function') ||
            typeof fetchImpl!=='function')throw error('INVALID_HOST');
        let base=null;
        if(baseUrl){
            const u=new URL(baseUrl);
            if(u.username || u.password || u.search || u.hash || u.pathname!=='/' ||
                !(u.protocol==='https:' || allowLoopback && u.protocol==='http:' && u.hostname==='127.0.0.1'))throw error('INVALID_SERVICE_URL');
            base=u.origin;
        }
        const now=()=>clock.now(),clients=new Map();
        const locked=fn=>(...args)=>{
            const old=credentialLocks.get(credentials) || Promise.resolve();
            const next=old.catch(()=>{}).then(()=>fn(...args));
            credentialLocks.set(credentials,next.catch(()=>{}));return next;
        };
        const safeLog=(event,code)=>{try{log(event,{code});}catch(_){} };
        const apiError=(code,status,retryAfterMs)=>Object.assign(error(code),{status,retryAfterMs});
        async function request(path,{method='GET',body,authenticated=true,signal:externalSignal}={}){
            if(!base)throw apiError('not-configured');
            const cred=authenticated?await credentials.get():null;
            if(authenticated && (!cred?.deviceToken || cred.expiresAt<=now() || cred.serviceOrigin!==base))throw apiError('auth-required',401);
            const headers={Accept:'application/json',...(method==='POST'?{'Content-Type':'application/json'}:{}),
                ...(cred?{Authorization:'Bearer '+cred.deviceToken}:{})};
            let response,raw;
            try{({response,raw}=await bounded(async timeoutSignal=>{
                const signal=externalSignal && typeof AbortSignal.any==='function'?AbortSignal.any([timeoutSignal,externalSignal]):timeoutSignal;
                const response=await fetchImpl(base+path,{method,headers,...(body!==undefined?{body:JSON.stringify(body)}:{}),
                    signal,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
                return {response,raw:await response.text()};
            },timeoutMs));}
            catch(e){safeLog('transport','offline');throw apiError('offline',0);}
            if(new TextEncoder().encode(raw).byteLength>1024*1024)throw apiError('schema',response.status);
            let data;try{data=JSON.parse(raw);}catch(_){throw apiError('schema',response.status);}
            if(!response.ok){
                if(response.status===422 && data.status==='rejected' && data.retryable!==true)return data;
                const code=response.status===401?'auth-required':response.status===403?'revoked':
                    response.status===429 || response.status>=500?'retryable':'rejected';
                const retry=Number(response.headers?.get?.('retry-after'))*1000;
                throw apiError(code,response.status,Number.isFinite(data.retryAfterMs)?data.retryAfterMs:Number.isFinite(retry)&&retry>0?retry:undefined);
            }
            return data;
        }
        const enc=value=>encodeURIComponent(value);
        const requireApi=value=>{if(value?.apiVersion!=='lcs-http-v1')throw apiError('schema');return value;};
        async function currentGrant(adapterId=null){
            const c=await credentials.get(),s=c?.selected;
            if(!c || c.expiresAt<=now() || c.serviceOrigin!==base || !s)throw error('NOT_CONNECTED');
            const em=adapterId?s.adapterEmitters?.[adapterId]:s.emitterId;
            if(!em)throw error('NOT_CONNECTED');
            return {profileId:c.profileId,connectionId:em,sessionId:s.sessionId,emitterId:em,role:s.role,authority:base};
        }
        function syncClient(grant,adapterId=null){
            const k=JSON.stringify([grant.profileId,grant.sessionId,grant.emitterId,grant.role]);
            if(clients.has(k))return clients.get(k);
            const bound=async()=>{const live=await currentGrant(adapterId);if(!sameIdentity(live,grant))throw error('ACCOUNT_CHANGED');return live;};
            const c=createClient({storage:store,getIdentity:bound,reduce,now,timeoutMs,
                transport:{
                    submit:async(envelope,{signal})=>{await bound();return request('/v1/connections/'+enc(grant.emitterId)+'/events',{method:'POST',body:envelope,signal});},
                    receipt:async(query,{signal})=>{await bound();return request('/v1/connections/'+enc(grant.emitterId)+'/receipts/'+enc(query.eventId),{signal});},
                    catchUp:async({after,limit},{signal})=>{
                        await bound();const page=await request('/v1/sessions/'+enc(grant.sessionId)+'/catchup?after='+enc(after)+'&limit='+limit,{signal});
                        if(page.sessionId!==grant.sessionId || page.role!==grant.role || !Array.isArray(page.events))throw apiError('schema');
                        const selected=(await credentials.get())?.selected;
                        const ownedEmitters=new Set([grant.emitterId,...Object.values(selected?.adapterEmitters || {})]);
                        const events=page.events.map(item=>{
                            const e=item.envelope?{...item.envelope,cursor:item.cursor,emitterId:item.emitterId}:item;
                            return {...e,ownEmitter:ownedEmitters.has(e.emitterId)};
                        });
                        return {sessionId:page.sessionId,events,nextCursor:page.cursor??after,more:page.more===true};
                    }
                }});
            clients.set(k,c);return c;
        }
        async function beginSignIn(options={}){
            const destination=options.returnUri || returnUri;
            const u=new URL(destination);
            if(u.protocol!=='https:' || u.username || u.password || u.search || u.hash)throw apiError('invalid-return-uri');
            const binding=await createBinding();
            const started=requireApi(await request('/v1/auth/start',{method:'POST',authenticated:false,
                body:{clientChallenge:binding.challenge,returnUri:destination}}));
            const auth=new URL(started.authorizeUrl);
            if(auth.origin!=='https://discord.com' || auth.pathname!=='/oauth2/authorize' || auth.searchParams.get('scope')!=='identify' ||
                auth.searchParams.get('state')!==started.state || !ID.test(started.attemptId || '') || !Number.isSafeInteger(started.expiresAt) || started.expiresAt<=now())throw apiError('schema');
            await store.transact('lcb.auth.attempt',()=>({next:{attemptId:started.attemptId,state:started.state,verifier:binding.verifier,
                returnUri:destination,expiresAt:started.expiresAt,serviceOrigin:base},value:null}));
            return {attemptId:started.attemptId,authorizeUrl:started.authorizeUrl};
        }
        async function completeSignIn({attemptId,callbackUrl}){
            const attempt=await store.transact('lcb.auth.attempt',old=>({next:null,value:old}));
            if(!attempt || attempt.attemptId!==attemptId || attempt.expiresAt<=now())throw apiError('attempt-expired');
            if(attempt.serviceOrigin!==base)throw apiError('attempt-service-changed');
            const callback=new URL(callbackUrl),expected=new URL(attempt.returnUri);
            if(callback.origin!==expected.origin || callback.pathname!==expected.pathname || callback.hash ||
                callback.searchParams.getAll('attempt').length!==1 || callback.searchParams.getAll('state').length!==1 ||
                callback.searchParams.get('attempt')!==attemptId || callback.searchParams.get('state')!==attempt.state ||
                [...callback.searchParams.keys()].some(k=>!['attempt','state','error'].includes(k)))throw apiError('invalid-callback');
            if(callback.searchParams.has('error'))throw apiError('sign-in-canceled');
            const completed=requireApi(await request('/v1/auth/complete',{method:'POST',authenticated:false,
                body:{attemptId,state:attempt.state,clientVerifier:attempt.verifier}}));
            if(!/^lcd_[\w-]{43}$/.test(completed.deviceToken || '') || !ID.test(completed.profileId || '') ||
                !ID.test(completed.deviceId || '') || !Number.isSafeInteger(completed.expiresAt) || completed.expiresAt<=now())throw apiError('schema');
            await credentials.set({...completed,serviceOrigin:base,selected:null});clients.clear();
            return {ok:true,profile:{profileId:completed.profileId,displayName:completed.displayName}};
        }
        async function signOut(){
            try{await request('/v1/auth/signout',{method:'POST',body:{}});}catch(_){}
            finally{await credentials.clear();await store.transact('lcb.auth.attempt',()=>({next:null,value:null}));clients.clear();}
            return {signedOut:true};
        }
        async function listSessions(){
            const me=requireApi(await request('/v1/me')),cred=await credentials.get();
            if(me.profileId!==cred?.profileId || me.deviceId!==cred?.deviceId || !Array.isArray(me.sessions))throw apiError('auth-scope-changed');
            return me.sessions;
        }
        async function joinSession(inviteCode){return request('/v1/sessions/join',{method:'POST',body:{inviteCode}});}
        async function enroll(sessionId,adapterId=null){
            const memberships=await listSessions(),member=memberships.find(s=>s.sessionId===sessionId);
            if(!member)throw apiError('not-a-member');
            const connection=await request('/v1/sessions/'+enc(sessionId)+'/connections',{method:'POST',body:adapterId?{adapterId}:{}});
            if(connection.sessionId!==sessionId || !ID.test(connection.emitterId || '') || !Array.isArray(connection.controls) ||
                connection.adapterId!==adapterId)throw apiError('schema');
            const cred=await credentials.get(),previous=cred?.selected;
            let selected=previous?.sessionId===sessionId?previous:{sessionId,role:member.role,controls:member.controls || [],
                emitterId:null,adapterEmitters:{},actorId:null};
            selected={...selected,role:member.role,controls:member.controls || [],capabilities:connection.capabilities || {privateWrite:false}};
            if(adapterId)selected.adapterEmitters={...selected.adapterEmitters,[adapterId]:connection.emitterId};
            else selected.emitterId=connection.emitterId;
            if(!selected.actorId && selected.controls.length===1)selected.actorId=selected.controls[0];
            await credentials.set({...cred,selected});
            return {...connection,connectionId:connection.emitterId};
        }
        async function selectActor(actorId){
            const cred=await credentials.get();
            if(!cred?.selected?.controls.includes(actorId))throw apiError('actor-not-granted');
            await credentials.set({...cred,selected:{...cred.selected,actorId}});return {actorId};
        }
        async function revoke(connectionId){
            const cred=await credentials.get(),s=cred?.selected;if(!s)throw error('NOT_CONNECTED');
            const result=await request('/v1/sessions/'+enc(s.sessionId)+'/connections/revoke',{method:'POST',body:{emitterId:connectionId}});
            const updated={...s,adapterEmitters:{...s.adapterEmitters}};
            if(updated.emitterId===connectionId)updated.emitterId=null;
            for(const adapter of Object.keys(updated.adapterEmitters))if(updated.adapterEmitters[adapter]===connectionId)delete updated.adapterEmitters[adapter];
            await credentials.set({...cred,selected:updated});clients.clear();return result;
        }
        async function enqueue(fact){
            const cred=await credentials.get(),s=cred?.selected;if(!s)throw error('NOT_CONNECTED');
            const adapterId=fact.lane==='board'?fact.sourceRef?.adapterId:null;
            if(fact.lane==='board' && !adapterId)throw apiError('adapter-not-granted');
            const grant=await currentGrant(adapterId),actorId=fact.actorId??fact.subjectActorId??s.actorId;
            if(!adapterId && actorId && !s.controls.includes(actorId))throw apiError('actor-not-granted');
            const envelope={schemaVersion:1,sessionId:grant.sessionId,eventId:fact.eventId,kind:fact.kind,
                occurredAt:fact.occurredAt,audience:typeof fact.audience==='string'?{kind:fact.audience}:fact.audience,
                ...(actorId?{subjectActorId:actorId}:{}),...(fact.sourceRef?{sourceRef:fact.sourceRef}:{}),payload:fact.payload};
            return syncClient(grant,adapterId).enqueue(envelope,fact.lane || 'session');
        }
        async function activeClients(){
            const cred=await credentials.get(),s=cred?.selected;if(!s)return [];
            const active=[];
            if(s.emitterId)active.push(syncClient(await currentGrant()));
            for(const adapterId of Object.keys(s.adapterEmitters || {}))active.push(syncClient(await currentGrant(adapterId),adapterId));
            return active;
        }
        async function drain({lane,budgetMs=10000}={}){
            const active=await activeClients(),started=now();
            await Promise.all(active.map(async c=>{
                const state=await c.inspect(),lanes=lane?[lane]:[...new Set(state.queue.map(r=>r.lane))];
                await Promise.all(lanes.map(l=>c.flush(l,{budgetMs:Math.max(1,budgetMs-(now()-started))})));
                if(now()-started<budgetMs)await c.checkReceipts({budgetMs:Math.max(1,budgetMs-(now()-started))});
            }));
            const current=await status();
            const due=[];
            for(const client of active)for(const row of (await client.inspect()).queue){
                if(['queued','retry'].includes(row.state))due.push(Math.max(now(),row.nextAt || 0));
                else if(row.state==='sending')due.push(row.leaseUntil);
                else if(row.state==='accepted')due.push(now()+3000);
                else if(row.state==='blocked' && row.code==='DESTINATION_REJECTED')due.push(now()+60000);
            }
            return {counts:current.lanes,nextDueAt:due.length?Math.min(...due):null};
        }
        async function catchUp(){
            const grant=await currentGrant(),c=syncClient(grant);
            const result=await c.catchUp(),state=await c.inspect();return {...result,cursor:state.cursor,shared:state.shared};
        }
        async function sessionState(){
            const grant=await currentGrant();
            const body=await request('/v1/sessions/'+enc(grant.sessionId)+'/state');
            const live=await currentGrant();if(!sameIdentity(grant,live))throw apiError('auth-scope-changed');
            const view=body?.view;
            if(view?.sessionId!==grant.sessionId || view.viewer?.profileId!==grant.profileId || view.viewer?.role!==grant.role)throw apiError('schema');
            return clone(view);
        }
        async function status(){
            const c=await credentials.get(),signedIn=!!c?.deviceToken && c.expiresAt>now() && c.serviceOrigin===base,lanes={};
            if(signedIn)for(const client of await activeClients())for(const row of (await client.inspect()).queue){
                const lane=lanes[row.lane] ||= {queued:0,accepted:0,synced:0,rejected:0,superseded:0,blocked:0,overflow:false,lastError:null};
                if(['queued','retry','sending'].includes(row.state))lane.queued++;else if(own(lane,row.state))lane[row.state]++;
                if(row.code)lane.lastError=row.code;
            }
            return {signedIn,sessionId:c?.selected?.sessionId || null,actorId:c?.selected?.actorId || null,
                capabilities:c?.selected?.capabilities || {privateWrite:false},lanes,limit:500};
        }
        return {beginSignIn:locked(beginSignIn),completeSignIn:locked(completeSignIn),signOut:locked(signOut),listSessions,
            joinSession:locked(joinSession),enroll:locked(enroll),selectActor:locked(selectActor),revoke:locked(revoke),
            enqueue,drain,catchUp,sessionState,status};
    }
    return {createClient,createBinding,create,MAX_PENDING:500};
});
