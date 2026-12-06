// Component-by-component Preview validation. Pure: builds a test plan from the exact
// workspace drafts and judges sanitized Preview observations. No network, no credentials.
export const STATUS={
  VERIFIED:'VERIFIED',
  FAILED:'FAILED',
  BLOCKED:'BLOCKED BY MISSING CONFIGURATION',
  NA:'NOT APPLICABLE',
  UNOBSERVABLE:'NOT OBSERVABLE IN PREVIEW',
  NOT_EXECUTED:'NOT EXECUTED',
};

// Synthetic commerce fixture. Values are obviously artificial and never describe a real person or order.
export const FIXTURE={
  ecomm_pagetype:'audit',
  ecommerce:{currency:'USD',value:42.5,transaction_id:'AUDIT-TXN-1',coupon:'AUDITCOUPON',shipping:5,tax:2.5,
    search_term:'audit search',item_list_id:'audit-list',item_list_name:'Audit List',
    items:[{item_id:'AUDIT-SKU-1',item_name:'Audit Item One',price:15,quantity:2},{item_id:'AUDIT-SKU-2',item_name:'Audit Item Two',price:5,quantity:1}]},
  user_data:{email_address:'audit@example.com',first_name:'Audit',last_name:'Fixture',user_id:'audit-user-1',phone_number:'+15555550100',
    street:'1 Audit Way',city:'Testville',region:'CA',postal_code:'94000',country:'US'},
};
export const DECOY_EVENT='audit_decoy_event';
const QUANTITY=FIXTURE.ecommerce.items.reduce((n,i)=>n+i.quantity,0);
// Server event-data keys whose source value in the fixture is known.
const SERVER_KEYS={email_address:'user_data.email_address',first_name:'user_data.first_name',last_name:'user_data.last_name',user_id:'user_data.user_id',
  phone_number:'user_data.phone_number',city:'user_data.city',region:'user_data.region',postal_code:'user_data.postal_code',country:'user_data.country',
  value:'ecommerce.value',currency:'ecommerce.currency',transaction_id:'ecommerce.transaction_id',search_string:'ecommerce.search_term'};
const BUILTIN_TRIGGERS={'2147479553':'Container Loaded','2147479573':'Initialization','2147479572':'Consent Initialization'};
const PAGE_LABELS=['Consent Initialization','Initialization','Container Loaded','DOM Ready','Window Loaded'];
const PAGE_EVENT_NAMES={'Consent Initialization':'gtm.init_consent','Initialization':'gtm.init','Container Loaded':'gtm.js','DOM Ready':'gtm.dom','Window Loaded':'gtm.load'};
const WEB_TRIGGER_LABELS={domReady:'DOM Ready',pageview:'Container Loaded',windowLoaded:'Window Loaded',init:'Initialization',consentInit:'Consent Initialization'};

const PLACEHOLDER=/YOUR_VALUE_HERE/;
export const isPlaceholder=v=>PLACEHOLDER.test(String(v??''));
const get=(o,path)=>path.split('.').reduce((v,k)=>v?.[k],o);
const canon=v=>(typeof v==='string'?v:JSON.stringify(v)??'undefined').replace(/["'\s]/g,'');
const isUndefined=o=>!o||o.type==='undefined'||o.type==='null'||['undefined','null','',undefined].includes(o.value);
const param=(c,key)=>(c.parameter||[]).find(p=>p.key===key)?.value;

export function references(component){
  const out=new Set();
  const walk=p=>{if(!p)return;if(typeof p.value==='string')for(const m of p.value.matchAll(/\{\{([^}]+)\}\}/g))out.add(m[1]);(p.list||[]).forEach(walk);(p.map||[]).forEach(walk);};
  (component.parameter||[]).forEach(walk);
  return [...out];
}
function closure(names,byName){
  const seen=new Set();const visit=n=>{if(seen.has(n))return;seen.add(n);if(byName.get(n))references(byName.get(n)).forEach(visit);};
  names.forEach(visit);return [...seen];
}

// Trigger conditions over the two things Preview shows us: event name and (server) client name.
function conditionHolds(c,ctx){
  const [a,b]=(c.parameter||[]).map(p=>p.value);
  const left=a==='{{_event}}'||a==='{{Event Name}}'||a==='{{Event}}'?ctx.event:a==='{{Client Name}}'?ctx.client:undefined;
  if(left===undefined)return null;
  switch(c.type){case 'equals':return left===b;case 'contains':return left.includes(b);case 'startsWith':return left.startsWith(b);case 'endsWith':return left.endsWith(b);case 'matchRegex':return new RegExp(b).test(left);default:return null;}
}
export function serverTriggerMatches(trigger,ctx){
  const conditions=[...(trigger.customEventFilter||[]),...(trigger.filter||[])];
  let result=true;
  for(const c of conditions){const r=conditionHolds(c,ctx);if(r===null)return null;if(!r)result=false;}
  return result;
}
export function webTriggerLabel(trigger){
  if(trigger.type==='customEvent'){const c=(trigger.customEventFilter||[])[0];const [a,b]=(c?.parameter||[]).map(p=>p.value);return c?.type==='equals'&&a==='{{_event}}'&&!(trigger.filter||[]).length?b:null;}
  return (trigger.filter||[]).length?null:WEB_TRIGGER_LABELS[trigger.type]??null;
}

export function buildPlan(drafts,{interactions=[]}={}){
  const web=drafts.web;
  const labels=new Map((web.trigger||[]).map(t=>[t.triggerId,webTriggerLabel(t)]));
  for(const [id,label] of Object.entries(BUILTIN_TRIGGERS))labels.set(id,label);
  const customEvents=(web.trigger||[]).filter(t=>t.type==='customEvent').map(t=>labels.get(t.triggerId)).filter(Boolean);
  const scenarios=[
    {id:'page_load',kind:'navigation',labels:PAGE_LABELS,description:'Real reload of the site under Preview.'},
    {id:DECOY_EVENT,kind:'push',event:DECOY_EVENT,payload:{},description:'Event no trigger should match (negative control).'},
    // Events the site emits itself are produced by a real interaction, before any fixture data enters the data model.
    ...interactions.filter(i=>customEvents.includes(i.event)).map(i=>({id:i.event,kind:'click',event:i.event,selector:i.selector,description:`Real click on ${i.selector}; the site pushes the event.`})),
    ...[...new Set(customEvents)].filter(e=>!interactions.some(i=>i.event===e)).map(event=>({id:event,kind:'push',event,payload:FIXTURE,description:'Synthetic dataLayer event with the audit fixture.'})),
  ];
  return {scenarios,webTriggerLabels:Object.fromEntries(labels)};
}

const caseOf=(name,result,detail)=>({name,result,detail});
const worst=cases=>cases.some(c=>c.result==='fail')?'fail':cases.some(c=>c.result==='blocked')?'blocked':cases.every(c=>c.result==='na')?'na':cases.some(c=>c.result==='not-executed')?'not-executed':cases.some(c=>c.result==='unobservable')?'unobservable':'pass';

// Status policy for a tag. Order matters: a wrong firing decision outranks missing vendor IDs,
// which outrank a vendor rejection (a placeholder ID makes the rejection uninformative).
export function rollupTagStatus(cases){
  const by=Object.fromEntries(cases.map(c=>[c.name,c]));
  if(by.fires?.result==='not-executed')return {status:STATUS.NOT_EXECUTED,reason:by.fires.detail};
  for(const name of ['fires','no-misfire','parameters'])if(by[name]?.result==='fail')return {status:STATUS.FAILED,reason:by[name].detail};
  if(by.parameters?.result==='blocked')return {status:STATUS.BLOCKED,reason:`Firing logic verified. ${by.parameters.detail}`};
  for(const name of ['execution','delivery'])if(by[name]?.result==='fail')return {status:STATUS.FAILED,reason:by[name].detail};
  if(by.delivery?.result==='unobservable')return {status:STATUS.UNOBSERVABLE,reason:`Fired when expected and stayed silent otherwise. ${by.delivery.detail}`};
  return {status:STATUS.VERIFIED,reason:[by.fires?.detail,by.delivery?.detail].filter(Boolean).join(' ')};
}
function rollup(cases){
  const w=worst(cases);const first=r=>cases.find(c=>c.result===r)?.detail;
  if(w==='fail')return {status:STATUS.FAILED,reason:first('fail')};
  if(w==='blocked')return {status:STATUS.BLOCKED,reason:first('blocked')};
  if(w==='not-executed')return {status:STATUS.NOT_EXECUTED,reason:first('not-executed')};
  if(w==='unobservable')return {status:STATUS.UNOBSERVABLE,reason:first('unobservable')};
  if(w==='na')return {status:STATUS.NA,reason:first('na')};
  return {status:STATUS.VERIFIED,reason:cases.filter(c=>c.result==='pass').map(c=>c.detail).join(' ')};
}

// Which outgoing request belongs to a tag, judged from the tag type label Preview displays.
const DELIVERY=[
  {label:/Conversion Linker/i,none:'Sets first-party cookies only; no outgoing request is expected.'},
  {label:/GA4 Event|Google Tag|Google Analytics/i,match:e=>/\/g\/collect$/.test(e.path)},
  {label:/Data Tag/i,match:(e,tag)=>/\/data$/.test(e.path)&&(!e.event||e.event===param(tag,'event_name_standard'))},
  {label:/Facebook Pixel/i,match:e=>/facebook\.(com|net)$/.test(e.host)},
  {label:/Facebook Conversion API/i,match:e=>/facebook\.com$/.test(e.host)},
  {label:/LinkedIn/i,match:e=>/linkedin\.com$/.test(e.host)||/licdn\.com$/.test(e.host)},
  {label:/OpenAI/i,match:e=>/openai|chatgpt|oaistatic/.test(e.host)},
  {label:/Google Ads|Remarketing/i,match:e=>/doubleclick\.net$|google\.com$|googleadservices\.com$/.test(e.host)&&/ccm|rmkt|pagead|viewthroughconversion|conversion/.test(e.path)},
];
function deliveryCase(tag,typeLabel,requests){
  const rule=DELIVERY.find(r=>r.label.test(typeLabel||''));
  if(!rule)return caseOf('delivery','unobservable',`No request pattern is known for tag type "${typeLabel||tag.type}".`);
  if(rule.none)return caseOf('delivery','na',rule.none);
  const matched=requests.filter(e=>rule.match(e,tag));
  // Judge real responses when there are any; a locally mocked response says nothing about the vendor.
  const hits=matched.some(e=>!e.mocked)?matched.filter(e=>!e.mocked):matched;
  if(!hits.length)return caseOf('delivery','unobservable','No attributable outgoing request was captured while it fired.');
  if(hits.every(e=>!e.failed&&e.status==null))return caseOf('delivery','unobservable',`Request to ${[...new Set(hits.map(e=>e.host))].join(', ')} was emitted but Preview showed no response status.`);
  const bad=hits.filter(e=>e.failed||(e.status!=null&&!(e.status>=200&&e.status<400)));
  const where=[...new Set(hits.map(e=>e.host))].join(', ');
  if(bad.length)return caseOf('delivery','fail',`Request to ${where} was rejected (${[...new Set(bad.map(e=>e.failed?'network failure':'HTTP '+e.status))].join(', ')}).`);
  const mocked=hits.every(e=>e.mocked);
  return caseOf('delivery','pass',mocked?`Request to ${where} was emitted; the response was mocked by the audit, so vendor acceptance is not shown.`:`Request to ${where} returned HTTP ${[...new Set(hits.map(e=>e.status))].join('/')}; that does not prove vendor acceptance.`);
}

function evaluateLane({lane,draft,records,complete,requestsFor,expectTagOn,expectTriggerOn,expectValue}){
  const tags=draft.tag||[],triggers=draft.trigger||[],variables=draft.variable||[];
  const byName=new Map(variables.map(v=>[v.name,v]));
  const components=[];
  const add=(kind,c,id,cases,{status,reason},extra={})=>components.push({lane,kind,id,name:c.name,type:c.type,status,reason,cases,...extra});
  const firedIn=(r,name)=>r.fired.find(f=>f.name===name);

  const tagResults=new Map();
  for(const tag of tags){
    const judged=records.map(r=>({r,expected:expectTagOn(tag,r)}));
    const positive=judged.filter(j=>j.expected===true),negative=judged.filter(j=>j.expected===false);
    const cases=[];
    if(tag.paused){add('tag',tag,tag.tagId,[caseOf('fires','na','Tag is paused in this draft.')],{status:STATUS.NA,reason:'Tag is paused in this draft.'});continue;}
    if(!positive.length)cases.push(caseOf('fires','not-executed',judged.some(j=>j.expected===null)?'Its trigger uses a condition this suite cannot evaluate.':'No executed scenario matched its firing trigger.'));
    else{
      const missed=positive.filter(j=>!firedIn(j.r,tag.name));
      cases.push(missed.length?caseOf('fires','fail',`Did not fire on ${missed.map(j=>j.r.title).join(', ')} although its trigger matched.`):caseOf('fires','pass',`Fired on ${[...new Set(positive.map(j=>j.r.title))].join(', ')}.`));
      const misfired=negative.filter(j=>firedIn(j.r,tag.name));
      cases.push(misfired.length?caseOf('no-misfire','fail',`Fired on ${[...new Set(misfired.map(j=>j.r.title))].join(', ')} where no trigger matched.`):caseOf('no-misfire','pass',`Stayed silent on ${negative.length} non-matching events.`));
      const fired=positive.filter(j=>firedIn(j.r,tag.name));
      const refs=closure(references(tag),byName);
      const placeholders=refs.filter(n=>byName.get(n)?.type==='c'&&isPlaceholder(param(byName.get(n),'value')));
      const wrong=[];
      for(const {r} of fired)for(const n of refs){const v=byName.get(n);if(!v)continue;const e=expectValue(v,r);if(e&&!checkValue(e,r.variables[n]).ok)wrong.push(`${n} on ${r.title}`);}
      cases.push(wrong.length?caseOf('parameters','fail',`Referenced variables did not resolve as expected: ${[...new Set(wrong)].slice(0,6).join('; ')}.`)
        :placeholders.length?caseOf('parameters','blocked',`Depends on placeholder values: ${placeholders.join(', ')}.`)
        :caseOf('parameters','pass',`${refs.filter(n=>byName.has(n)).length} referenced variables resolved as expected.`));
      const failedRuns=fired.filter(j=>/fail/i.test(firedIn(j.r,tag.name).status||''));
      cases.push(failedRuns.length?caseOf('execution','fail',`Preview reported the tag as Failed on ${failedRuns.map(j=>j.r.title).join(', ')}.`):caseOf('execution','pass','Preview reported no execution failure.'));
      const typeLabel=fired.map(j=>firedIn(j.r,tag.name).typeLabel).find(Boolean);
      if(fired.length)cases.push(deliveryCase(tag,typeLabel,fired.flatMap(j=>requestsFor(j.r))));
      cases.push(caseOf('consent',tag.consentSettings?.consentStatus==='needed'?'unobservable':'na',tag.consentSettings?.consentStatus==='needed'?'Additional consent is required; consent-denied behaviour was not exercised.':'No additional consent requirement is configured on this tag.'));
    }
    const result=rollupTagStatus(cases);tagResults.set(tag.tagId,result);
    add('tag',tag,tag.tagId,cases,result,{firingTriggerIds:tag.firingTriggerId||[]});
  }

  for(const trigger of triggers){
    const bound=tags.filter(t=>!t.paused&&(t.firingTriggerId||[]).includes(trigger.triggerId));
    const judged=records.map(r=>({r,expected:expectTriggerOn(trigger,r)}));
    const positive=judged.filter(j=>j.expected===true),negative=judged.filter(j=>j.expected===false);
    const cases=[];
    if(judged.some(j=>j.expected===null))cases.push(caseOf('matches','unobservable','The trigger uses a condition this suite cannot evaluate from Preview.'));
    else if(!bound.length)cases.push(caseOf('matches','unobservable','No active tag uses this trigger, so Preview shows no effect of it matching.'));
    else if(!positive.length)cases.push(caseOf('matches','not-executed','No executed scenario produced a matching event.'));
    else{
      const missed=positive.flatMap(j=>bound.filter(t=>!firedIn(j.r,t.name)).map(t=>`${t.name} on ${j.r.title}`));
      cases.push(missed.length?caseOf('matches','fail',`Matching event did not fire: ${missed.slice(0,4).join('; ')}.`):caseOf('matches','pass',`Matched ${[...new Set(positive.map(j=>j.r.title))].join(', ')} and fired all ${bound.length} bound tags.`));
      const leaks=negative.flatMap(j=>bound.filter(t=>expectTagOn(t,j.r)===false&&firedIn(j.r,t.name)).map(t=>`${t.name} on ${j.r.title}`));
      cases.push(leaks.length?caseOf('rejects','fail',`Bound tags fired on non-matching events: ${leaks.slice(0,4).join('; ')}.`):caseOf('rejects','pass',`Did not fire its tags on ${negative.length} non-matching events.`));
    }
    add('trigger',trigger,trigger.triggerId,cases,rollup(cases));
  }

  const usedBy=new Map();
  for(const c of [...tags,...variables])for(const n of references(c))usedBy.set(n,[...(usedBy.get(n)||[]),c.name]);
  const builtins=(draft.builtInVariable||[]).map(b=>({name:b.name,type:'builtin',builtin:true}));
  for(const variable of [...variables,...builtins]){
    const cases=[];const positives=[],negatives=[],wrong=[];
    for(const r of records){
      const e=expectValue(variable,r);if(!e)continue;
      const check=checkValue(e,r.variables[variable.name]);
      if(!check.ok)wrong.push(`${r.title}: expected ${check.expected}, Preview showed ${check.observed}`);
      else (e.kind==='undefined'?negatives:positives).push(r.title);
    }
    const constant=variable.type==='c';
    if(!records.length)cases.push(caseOf('resolves','not-executed','No Preview event was captured.'));
    else if(wrong.length)cases.push(caseOf('resolves','fail',wrong.slice(0,3).join('; ')+'.'));
    else if(constant&&isPlaceholder(param(variable,'value')))cases.push(caseOf('resolves','blocked',`Resolves to the template placeholder "${param(variable,'value')}"; the real value was never configured.`));
    else if(positives.length)cases.push(caseOf('resolves','pass',`Resolved to the expected value on ${positives.length} events${negatives.length?` and stayed undefined on ${negatives.length} events without source data`:''}.`));
    else if(!usedBy.get(variable.name)?.length)cases.push(caseOf('resolves','na','No tag or variable references it and no exercised event populates it.'));
    else if(!complete)cases.push(caseOf('resolves','not-executed','Not populated by the scenarios that ran; the remaining scenarios were not executed.'));
    else cases.push(caseOf('resolves','fail',`Never populated in any exercised scenario although the fixture supplied its source; used by ${[...new Set(usedBy.get(variable.name))].slice(0,3).join(', ')}.`));
    add(variable.builtin?'builtInVariable':'variable',variable,variable.variableId??variable.name,cases,rollup(cases),{usedBy:[...new Set(usedBy.get(variable.name)||[])]});
  }
  return components;
}

function checkValue(expectation,observed){
  const shown=isUndefined(observed)?'undefined':String(observed.value).slice(0,80);
  if(observed?.redacted)return {ok:expectation.kind!=='undefined'&&observed.matchesConfigured!==false,expected:'configured value',observed:'[redacted]'};
  switch(expectation.kind){
    case 'undefined':return {ok:isUndefined(observed),expected:'undefined',observed:shown};
    case 'defined':return {ok:!isUndefined(observed),expected:'a defined value',observed:shown};
    case 'equals':return {ok:!isUndefined(observed)&&canon(observed.value)===canon(expectation.value),expected:canon(expectation.value).slice(0,80),observed:shown};
    case 'contains':return {ok:!isUndefined(observed)&&expectation.values.every(v=>canon(observed.value).includes(canon(v))),expected:'a value containing '+expectation.values.map(canon).join(', ').slice(0,80),observed:shown};
    default:return {ok:true};
  }
}

const plain=v=>v&&typeof v==='object'&&!Array.isArray(v);
function merge(model,push){for(const [k,v] of Object.entries(push)){if(k==='event')continue;if(plain(v)&&plain(model[k]))merge(model[k],v);else model[k]=v===undefined?undefined:JSON.parse(JSON.stringify(v));}return model;}
// GTM keeps a data model across events. Replay every recorded push, in order, to know what a
// Data Layer Variable should hold at each event. Returns scenario id -> model at its named event.
export function dataModels(plan,observations){
  const model={},models={};
  for(const s of plan.scenarios.filter(s=>s.kind!=='navigation')){
    const pushes=observations.pushes?.[s.id]??(s.kind==='push'?[{event:s.event,...s.payload}]:[]);
    let snapshot;
    for(const push of pushes){merge(model,push);if(push.event===s.event&&!snapshot)snapshot=JSON.parse(JSON.stringify(model));}
    models[s.id]=snapshot??JSON.parse(JSON.stringify(model));
  }
  return models;
}
function webExpectation(variable,record,byName,page,models){
  const model=models[record.scenario];
  if(variable.builtin){
    if(variable.name==='Event')return {kind:'equals',value:record.event||PAGE_EVENT_NAMES[record.title]};
    if(variable.name==='Debug Mode')return {kind:'equals',value:true};   // every record here was captured in Preview
    const pageValue={'Page URL':page?.url,'Page Hostname':page?.hostname,'Page Path':page?.path,'Referrer':page?.referrer}[variable.name];
    return pageValue===undefined?null:{kind:'equals',value:pageValue};
  }
  if(variable.type==='c')return {kind:'equals',value:param(variable,'value')};
  if(variable.type==='v'){
    if(!model)return null;                       // page load: pushes interleave with the built-in events
    const v=get(model,param(variable,'name'));
    return v===undefined||v===null?{kind:'undefined'}:{kind:'equals',value:v};
  }
  if(!(variable.parameter||[]).length)return {kind:'defined'};
  const items=model?.ecommerce?.items;
  if(param(variable,'orderItems')){
    if(!Array.isArray(items))return null;        // template output for missing input is template-defined
    const task=(variable.parameter||[]).find(p=>/_task$/.test(p.key))?.value;
    return task==='numitems'?{kind:'equals',value:items.reduce((n,i)=>n+i.quantity,0)}:{kind:'contains',values:items.map(i=>i.item_id)};
  }
  if(!model)return null;
  // Composite variables (event settings, user-provided data): must carry the scalars they reference.
  const scalars=references(variable).map(n=>byName.get(n)).filter(Boolean).map(v=>webExpectation(v,record,byName,page,models)).filter(e=>e?.kind==='equals'&&typeof e.value!=='object').map(e=>e.value);
  return scalars.length?{kind:'contains',values:scalars}:{kind:'defined'};
}
function serverExpectation(variable,record){
  if(variable.builtin)return {kind:'equals',value:variable.name==='Client Name'?record.client:record.event};
  if(variable.type==='c')return {kind:'equals',value:param(variable,'value')};
  if(variable.type==='ed'){
    const key=param(variable,'keyPath');const sent=record.eventData?.[key];
    if(sent===undefined||['undefined','null',''].includes(sent))return {kind:'undefined'};
    const source=record.kind==='push'&&record.scenario!==DECOY_EVENT?(key==='num_items'?QUANTITY:SERVER_KEYS[key]&&get(FIXTURE,SERVER_KEYS[key])):undefined;
    // Must mirror the event data the client parsed, and that must be the fixture value the browser sent.
    return source!==undefined&&canon(sent)!==canon(source)?{kind:'equals',value:source}:{kind:'equals',value:sent};
  }
  return null;
}

export function evaluate({drafts,plan,observations}){
  const executed=new Set(observations.scenarios.filter(s=>s.executed).map(s=>s.id));
  const webRecords=observations.web.filter(r=>executed.has(r.scenario));
  const serverRecords=observations.server.filter(r=>executed.has(r.scenario));
  const labels=plan.webTriggerLabels;
  // A run limited to some scenarios (--only) is never complete, whatever it executed.
  const complete=!plan.partial&&plan.scenarios.every(s=>executed.has(s.id));
  const models=dataModels(plan,observations);
  const webByName=new Map((drafts.web.variable||[]).map(v=>[v.name,v]));
  const serverTriggers=new Map((drafts.server.trigger||[]).map(t=>[t.triggerId,t]));
  const any=results=>results.includes(true)?true:results.includes(null)?null:false;

  const components=[
    ...evaluateLane({lane:'web',draft:drafts.web,records:webRecords,complete,
      requestsFor:r=>observations.egress.filter(e=>e.scenario===r.scenario),
      expectTriggerOn:(t,r)=>labels[t.triggerId]==null?null:labels[t.triggerId]===r.title,
      expectTagOn:(tag,r)=>any((tag.firingTriggerId||[]).map(id=>labels[id]==null?null:labels[id]===r.title)),
      expectValue:(v,r)=>webExpectation(v,r,webByName,observations.page,models)}),
    ...evaluateLane({lane:'server',draft:drafts.server,records:serverRecords,complete,
      requestsFor:r=>r.outgoing||[],
      expectTriggerOn:(t,r)=>serverTriggerMatches(t,r),
      expectTagOn:(tag,r)=>any((tag.firingTriggerId||[]).map(id=>serverTriggers.get(id)?serverTriggerMatches(serverTriggers.get(id),r):null)),
      expectValue:(v,r)=>serverExpectation(v,r)}),
  ];

  // Clients: each must claim the requests on its own path and nothing else.
  for(const client of drafts.server.client||[]){
    const own=r=>client.type==='gaaw_client'?/\/g\/collect/.test(r.requestPath||''):!/\/g\/collect/.test(r.requestPath||'');
    const mine=serverRecords.filter(own),others=serverRecords.filter(r=>!own(r));
    const cases=[];
    if(!mine.length)cases.push(caseOf('claims','not-executed','No request for this client reached the server container.'));
    else{
      const lost=mine.filter(r=>r.client!==client.name||!r.claimed);
      cases.push(lost.length?caseOf('claims','fail',`Did not claim ${lost.length} of ${mine.length} requests on its path.`):caseOf('claims','pass',`Claimed all ${mine.length} requests on its path.`));
      const wrongName=mine.filter(r=>r.sentEvent&&r.sentEvent!==r.event);
      cases.push(wrongName.length?caseOf('parses','fail',`Event name differs from what the browser sent on ${wrongName.map(r=>r.title).join(', ')}.`):caseOf('parses','pass',`Produced the event names the browser sent (${[...new Set(mine.map(r=>r.event))].join(', ')}).`));
      const stolen=others.filter(r=>r.client===client.name);
      cases.push(stolen.length?caseOf('rejects','fail',`Claimed ${stolen.length} requests that belong to another client.`):caseOf('rejects','pass',`Left ${others.length} requests on other paths alone.`));
    }
    const r=rollup(cases);components.push({lane:'server',kind:'client',id:client.clientId,name:client.name,type:client.type,cases,...r});
  }

  const findings=[];
  const byStatus=s=>components.filter(c=>c.status===s);
  const placeholders=components.filter(c=>c.kind==='variable'&&c.status===STATUS.BLOCKED);
  if(placeholders.length)findings.push({id:'placeholder-configuration',severity:'blocking',title:`${placeholders.length} constants still hold template placeholders`,detail:`${byStatus(STATUS.BLOCKED).filter(c=>c.kind==='tag').length} tags depend on them and cannot deliver to a real vendor account.`,components:placeholders.map(c=>`${c.lane}:${c.name}`)});
  for(const c of byStatus(STATUS.FAILED))findings.push({id:`failed:${c.lane}:${c.kind}:${c.id}`,severity:'blocking',title:`${c.lane} ${c.kind} "${c.name}" failed`,detail:c.reason,components:[`${c.lane}:${c.name}`]});
  const duplicate=observations.scenarios.filter(s=>s.executed).filter(s=>{const ga=observations.egress.filter(e=>e.scenario===s.id&&/\/g\/collect$/.test(e.path)&&e.event);return [...new Set(ga.map(e=>e.event))].some(ev=>ga.some(e=>e.event===ev&&e.firstParty)&&ga.some(e=>e.event===ev&&!e.firstParty));});
  if(duplicate.length)findings.push({id:'duplicate-ga4-route',severity:'blocking',title:'GA4 events leave the browser twice',detail:`The same event was sent both to the server container and directly to Google Analytics in: ${duplicate.map(s=>s.id).join(', ')}.`,components:[]});

  const count=list=>Object.fromEntries(Object.values(STATUS).map(s=>[s,list.filter(c=>c.status===s).length]));
  const summary={total:components.length,byStatus:count(components),byLaneKind:{}};
  for(const c of components){const k=`${c.lane} ${c.kind}`;(summary.byLaneKind[k]??=[]).push(c);}
  for(const k of Object.keys(summary.byLaneKind))summary.byLaneKind[k]=count(summary.byLaneKind[k]);
  const blocking=findings.some(f=>f.severity==='blocking');
  const gaps=summary.byStatus[STATUS.NOT_EXECUTED]+summary.byStatus[STATUS.UNOBSERVABLE];
  return {components,findings,summary,coverage:gaps?'INCOMPLETE':'COMPLETE',readiness:blocking?'DO NOT PUBLISH':gaps?'INCOMPLETE':'READY FOR PUBLISH'};
}

// A GA4 hit that reached the server with the real measurement ID is not a guard failure when it came from the
// page that was open before the guard was installed: only during the page-load scenario, and only when its GA4
// page ID (_p) is known and differs from every page ID the guard has rewritten. Anything else is a leak.
export function isPreGuardHit({scenario,pageId,guardedPages}){
  return scenario==='page_load'&&!!pageId&&guardedPages.size>0&&!guardedPages.has(pageId);
}
