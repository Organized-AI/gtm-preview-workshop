import {serverMarkdown} from './sgtm-report.mjs';
// Every check is one entry: its finding kind, how it tests a step, and which
// evidence fields identify "the same finding" across runs (used for dispositions).
// `run` receives one step's slice of the observations and returns one evidence
// object per finding. `identity` lists only fields that name the thing; counts,
// HTTP status and message text may change between runs without it being new.
// Requests a vendor sends more than once per page on purpose. GA4 sends
// user_engagement whenever the tab is hidden or closed, so switching windows repeats it.
const repeatsByDesign=h=>(h.vendor==='ga4'||h.vendor==='sgtm')&&h.event==='user_engagement';   // sgtm: the same GA4 hit sent first-party

export const CHECKS=[
 {kind:'expected_event_missing',
  identity:e=>[e.expected],
  run:({action,events})=>action.expectedEvent&&!events.some(e=>e.event===action.expectedEvent)?[{expected:action.expectedEvent}]:[]},

 {kind:'parameters_missing',
  identity:e=>[e.event,[...(e.missing||[])].sort()],
  run:({action,hits})=>!action.requiredParams?[]:hits.flatMap(hit=>{
   const missing=action.requiredParams.filter(p=>hit.params[p]===undefined||hit.params[p]==='');
   return missing.length?[{event:hit.event,missing}]:[];
  })},

 {kind:'request_failed',
  identity:e=>[e.event],
  run:({hits})=>hits.filter(h=>h.failed||h.status>=400).map(h=>({event:h.event,status:h.status,failed:h.failed}))},

 {kind:'duplicate_hits',
  identity:e=>[e.payload?.[0],e.payload?.[1]],
  run:({hits})=>{
   const counts=new Map();
   for(const h of hits){if(repeatsByDesign(h))continue;const key=JSON.stringify([h.vendor,h.event,h.params,h.frame]);counts.set(key,(counts.get(key)||0)+1);}
   return [...counts].filter(([,count])=>count>1).map(([payload,count])=>({payload:JSON.parse(payload),count}));
  }},

 {kind:'blocked_by_consent',
  identity:e=>[e.event,e.type],
  run:({events,consent})=>events.filter(e=>e.requiresConsent&&consent[e.requiresConsent]==='denied').map(e=>({event:e.event,type:e.requiresConsent,state:'denied'}))},

 // One console finding per action; browser-generated HTTP errors mirror request_failed.
 {kind:'page_error',
  identity:()=>[],
  run:({console})=>{
   const errors=console.filter(x=>!/Failed to load resource/.test(x.message));
   return errors.length?[{messages:errors.map(x=>x.message)}]:[];
  }},

 {kind:'llm_stream_incomplete',
  identity:e=>[e.api],
  run:({llm})=>llm.filter(s=>!s.stream.complete).map(s=>({api:s.stream.api,terminal:s.stream.terminal,events:s.stream.events}))},

 // Live-only tags cannot fire in Preview: reported, but never a failure.
 {kind:'unobservable',failing:false,
  identity:e=>[e.tag],
  run:({messages})=>messages.filter(m=>m.liveOnly).map(m=>({tag:m.tag,reason:'live-only'}))},

 {kind:'tag_fired_nothing_sent',
  identity:e=>[e.tag],
  run:({messages,hits})=>messages.filter(m=>!m.liveOnly&&m.fired&&!hits.some(h=>h.event===m.tag)).map(m=>({tag:m.tag}))},
];
const byKind=new Map(CHECKS.map(c=>[c.kind,c]));

// Identity fields for a finding; unknown kinds fall back to their whole evidence.
export const identityOf=f=>byKind.get(f.kind)?.identity(f.evidence||{})??f.evidence;
// Whether an open finding of this kind fails the audit.
export const fails=kind=>byKind.get(kind)?.failing!==false;

export function check(observations){
 const findings=[];const consent={analytics_storage:'denied',ad_storage:'denied'};
 const at=(list,step)=>(list||[]).filter(x=>x.step===step);
 for(const action of observations.steps){
  const step=action.id,events=at(observations.events,step);
  // Consent is carried forward: a step sees every update up to and including its own.
  for(const e of events)for(const key of ['analytics_storage','ad_storage'])if(e[key])consent[key]=e[key];
  const slice={action,events,consent,hits:at(observations.hits,step),messages:at(observations.messages,step).map(m=>m.payload),console:at(observations.console,step),llm:at(observations.llm,step)};
  for(const c of CHECKS)for(const evidence of c.run(slice))findings.push({step,kind:c.kind,evidence});
 }
 return {version:1,status:findings.some(f=>fails(f.kind))?'FAIL':'PASS',findings,summary:{actions:observations.steps.length,hits:observations.hits.length,findings:findings.length,...llmSummary(observations.llm)}};
}

// Key and Disposition columns appear only once dispositions have been applied.
export function markdown(result){
 const keyed=result.findings.some(f=>f.key);const cell=v=>String(v??'').replaceAll('|','\\|');
 const head=keyed?'| Key | Step | Finding | Disposition | Evidence |\n|---|---|---|---|---|\n':'| Step | Finding | Evidence |\n|---|---|---|\n';
 const row=f=>keyed?`| ${f.key} | ${f.step} | ${f.kind} | ${f.disposition||'open'} | ${cell(JSON.stringify(f.evidence))} |`:`| ${f.step} | ${f.kind} | ${cell(JSON.stringify(f.evidence))} |`;
 return `# Local GTM audit\n\nStatus: ${result.status}\n\n${head}`+result.findings.map(row).join('\n')+'\n'+serverMarkdown(result);
}

// Totals across streamed LLM responses; omitted entirely when none were seen.
function llmSummary(streams=[]){
 if(!streams.length)return {};
 const sum=f=>streams.reduce((n,s)=>n+(f(s)||0),0);
 const rows=streams.flatMap(s=>s.events||[]);const distinct=f=>[...new Set(streams.map(f).filter(Boolean))].sort();
 return {llm:{streams:streams.length,events:sum(s=>s.stream.events),inputs:sum(s=>s.inputs?.items),input_tokens:sum(s=>s.stream.usage?.input_tokens),output_tokens:sum(s=>s.stream.usage?.output_tokens),
  by_role:{user:rows.filter(r=>r.role==='user').length,assistant:rows.filter(r=>r.role==='assistant').length},providers:distinct(s=>s.provider),models:distinct(s=>s.model?.served||s.model?.requested)}};
}
