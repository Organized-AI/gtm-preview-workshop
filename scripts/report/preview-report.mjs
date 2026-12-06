// Atlas-style report shown to the user when a Preview run finishes (report.html).
// Inputs are already sanitized: run.json (steps, events, statuses, hosts) and inventory.json (component
// identities only — no parameter values, so no tokens or IDs from the containers end up in the page).
// Usage: node scripts/report/preview-report.mjs <run dir>
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
const here=dirname(fileURLToPath(import.meta.url));

export const STATUSES=[
  {name:'OBSERVED',color:'#5ce1a4'},      // tag fired and Preview reported no failure / client claimed / trigger's tags fired
  {name:'FAILED',color:'#ff625f'},        // Preview reported the tag as Failed
  {name:'NOT OBSERVED',color:'#a69f8b'},  // did not fire in this visit (not a defect unless its trigger was exercised)
  {name:'NOT TESTED',color:'#6f6955'},    // variables: a journey run does not read their values
];

// Identities only. Called with the drafts in memory; the result is safe to write to disk.
export function inventoryFromDrafts(drafts){
  return Object.entries(drafts).map(([lane,d])=>({lane,components:['tag','trigger','variable','client'].flatMap(kind=>(d[kind]||[]).map(x=>({kind,id:x[kind+'Id'],name:x.name,type:x.type,fingerprint:x.fingerprint,...(kind==='tag'?{firingTriggerIds:x.firingTriggerId||[],paused:!!x.paused}:{})})))}));
}

// Statuses when every component was verified by the suite.
export const VERIFIED_STATUSES=[
  {name:'VERIFIED',color:'#5ce1a4'},{name:'FAILED',color:'#ff625f'},{name:'BLOCKED BY MISSING CONFIGURATION',color:'#ffad58'},
  {name:'NOT OBSERVABLE IN PREVIEW',color:'#65b7ff'},{name:'NOT EXECUTED',color:'#a69f8b'},{name:'NOT APPLICABLE',color:'#6f6955'},
];

export function buildPayload(run,inventory){
  const verified=run.verification?.components?new Map(run.verification.components.map(c=>[`${c.lane}:${c.kind}:${c.id}`,c])):null;
  const proposalsFor=new Map();
  for(const p of run.audit?.proposals||[])for(const c of p.components){const k=`${c.lane}:${c.kind}:${c.id}`;proposalsFor.set(k,[...(proposalsFor.get(k)||[]),p]);}
  const steps=run.steps||[];
  const fired={web:new Map(),server:new Map()};   // tag name -> {steps:Set, events:Set, failed:bool}
  for(const s of steps)for(const lane of ['web','server'])for(const e of s[lane]||[])for(const t of e.fired||[]){
    const m=fired[lane].get(t.name)||{steps:new Set(),events:new Set(),failed:false,failedSteps:new Set(),out:new Set()};
    m.steps.add(s.n);m.events.add(e.event);if(/fail/i.test(t.status||'')){m.failed=true;m.failedSteps.add(s.n);}
    for(const o of e.outgoing||[])if(o.side==='server')m.out.add(`${o.host} ${o.status??'?'}`);
    fired[lane].set(t.name,m);
  }
  const claimed=new Map();
  for(const s of steps)for(const e of s.server||[])if(e.client&&e.claimed){const m=claimed.get(e.client)||{steps:new Set(),events:new Set()};m.steps.add(s.n);m.events.add(e.event);claimed.set(e.client,m);}
  const list=xs=>[...xs].join(', ');
  const nodes=[];
  for(const lane of inventory){
    const tags=lane.components.filter(c=>c.kind==='tag');
    for(const c of lane.components){
      let status='NOT TESTED',evidence='A real-traffic run does not read variable values. Use --suite for value checks.',stepsSeen=[];
      if(c.kind==='tag'){
        const f=fired[lane.lane].get(c.name);
        if(c.paused){status='NOT OBSERVED';evidence='Paused in this draft.';}
        else if(!f){status='NOT OBSERVED';evidence='Did not fire during this visit. Not a defect by itself: its trigger may not have been exercised by these steps.';}
        else{stepsSeen=[...f.steps];status=f.failed?'FAILED':'OBSERVED';
          evidence=`${f.failed?`Preview reported Failed on step ${list(f.failedSteps)}. `:''}Fired on step ${list(f.steps)} (${list(f.events)}).${f.out.size?` Requests the server sent for those events: ${list(f.out)}.`:''} Firing does not prove a vendor accepted the hit.`;}
      }else if(c.kind==='trigger'){
        const bound=tags.filter(t=>!t.paused&&t.firingTriggerIds.includes(c.id));
        const hit=bound.filter(t=>fired[lane.lane].has(t.name));
        if(!bound.length){status='NOT OBSERVED';evidence='No active tag uses this trigger.';}
        else if(hit.length){status='OBSERVED';stepsSeen=[...new Set(hit.flatMap(t=>[...fired[lane.lane].get(t.name).steps]))].sort((a,b)=>a-b);evidence=`Matched during this visit: ${hit.length} of ${bound.length} bound tags fired (${hit.map(t=>t.name).join(', ')}).`;}
        else{status='NOT OBSERVED';evidence=`None of its ${bound.length} tags fired, so this visit did not produce a matching event.`;}
      }else if(c.kind==='client'){
        const m=claimed.get(c.name);
        if(m){status='OBSERVED';stepsSeen=[...m.steps];evidence=`Claimed requests on step ${list(m.steps)} (${list(m.events)}).`;}
        else{status='NOT OBSERVED';evidence='Claimed no request during this visit.';}
      }
      const key=`${lane.lane}:${c.kind}:${c.id}`;
      // With verification, the suite's verdict is the status; what the real visit showed is added as context.
      const v=verified?.get(key);
      if(verified){const visit=c.kind==='variable'?'':` In the real visit: ${status==='OBSERVED'?'fired':status==='FAILED'?'failed':'not seen'}.`;status=v?.status||'NOT EXECUTED';evidence=(v?`${v.reason} [${v.cases.map(x=>`${x.name}: ${x.result}`).join(', ')}]`:'Not covered by the verification run.')+visit;}
      const proposed=(proposalsFor.get(key)||[]).filter(p=>!p.kept).map(p=>({id:p.id,action:p.action,title:p.title}));
      nodes.push({...c,key,lane:lane.lane,status,evidence,proposed,steps:stepsSeen.sort((a,b)=>a-b)});
    }
  }
  const keys=new Set(nodes.map(n=>n.key)),edges=[];
  for(const n of nodes)for(const t of n.firingTriggerIds||[]){const k=`${n.lane}:trigger:${t}`;if(keys.has(k))edges.push({source:n.key,target:k});}

  const count=(kind,status)=>nodes.filter(n=>n.kind===kind&&n.status===status).length;
  const tags=nodes.filter(n=>n.kind==='tag');
  const failedTags=tags.filter(n=>n.status==='FAILED');
  const total=s=>nodes.filter(n=>n.status===s).length;
  const audit=run.audit||{proposals:[],summary:{proposals:0,componentsTouched:0}};
  const blockedTotal=(run.blockedBrowserHits||[]).reduce((a,b)=>a+b.count,0);
  const unflaggedReal=(run.debugTraffic||[]).filter(v=>v.unflagged>v.placeholder);

  const findings=[];
  for(const f of run.verification?.findings||[])if(!f.id.startsWith('failed:'))findings.push({title:f.title,tone:'FAIL',evidence:f.detail,next:'See the proposed workspace changes below.'});
  for(const n of verified?nodes.filter(n=>n.status==='FAILED'):[])findings.push({title:`${n.lane} ${n.kind} “${n.name}” failed verification`,tone:'FAIL',evidence:n.evidence,next:'Fix the component in the draft and rerun.'});
  if(!verified&&failedTags.length){
    const outs=new Map();for(const s of steps)for(const e of s.server||[])for(const o of e.outgoing||[])if(o.side==='server'&&!(o.status>=200&&o.status<400))outs.set(o.host,`${o.host} ${o.status??'no response'}${o.placeholder?' (placeholder ID in URL)':''}`);
    findings.push({title:`${failedTags.length} tags failed in Preview`,tone:'FAIL',evidence:`${failedTags.map(t=>`${t.lane} "${t.name}"`).join('; ')}.${outs.size?` Rejected requests: ${[...outs.values()].join('; ')}.`:''}`,next:'Replace placeholder vendor IDs and credentials in the draft, then rerun.'});
  }
  const placeholderHosts=new Set();for(const s of steps)for(const e of s.server||[])for(const o of e.outgoing||[])if(o.placeholder)placeholderHosts.add(o.host);
  if(placeholderHosts.size)findings.push({title:'Vendor requests carry template placeholder IDs',tone:'PARTIAL',evidence:`Requests to ${list(placeholderHosts)} contain PUT_YOUR_VALUE_HERE / YOUR_VALUE_HERE. No real account receives them.`,next:'Fill in the real IDs before treating these vendors as tracked.'});
  if(unflaggedReal.length)findings.push({title:'Unflagged hits reached real accounts',tone:'FAIL',evidence:`${unflaggedReal.map(v=>`${v.vendor} (${v.side}) ×${v.unflagged-v.placeholder}`).join('; ')}${run.allowUnflagged?.length?` — explicitly allowed with --allow-unflagged=${run.allowUnflagged.join(',')}.`:'.'}`,next:'Remove the source of unflagged traffic or keep it explicitly allowed per run.'});
  if(run.status!=='complete')findings.push({title:'Run did not complete',tone:'FAIL',evidence:run.error||'Stopped before the last step.',next:'Fix the cause and rerun.'});

  const wt=inventory.find(l=>l.lane==='web'),st=inventory.find(l=>l.lane==='server');
  const focus=Math.max(0,steps.findIndex(s=>(s.web||[]).some(e=>e.fired?.length&&!/^(gtm\.|Consent Initialization|Initialization|Container Loaded|DOM Ready|Window Loaded)/.test(e.event))));
  return {
    identity:`${run.site} · web ${run.target.web.id} “${run.target.web.name}” (${run.target.web.workspaceName})${run.target.server?` · server ${run.target.server.id} “${run.target.server.name}” (${run.target.server.workspaceName})`:' · no server container'} · ${run.date.slice(0,16).replace('T',' ')} UTC`,
    verdict:verified?{text:`${run.verification.readiness} · COVERAGE ${run.verification.coverage}`,tone:run.verification.readiness==='READY FOR PUBLISH'?'PASS':'FAIL'}
      :failedTags.length||run.status!=='complete'?{text:`${run.status==='complete'?'VISIT COMPLETE':'RUN STOPPED'} · COMPONENTS NOT VERIFIED`,tone:'FAIL'}:{text:'VISIT COMPLETE · COMPONENTS NOT VERIFIED',tone:'PARTIAL'},
    headline:verified?['Every component tested.','Here is what to fix and what to remove.']:['Visit complete.','Components are not verified yet.'],
    summary:`${nodes.length} components in the previewed drafts (${wt?wt.components.length:0} web, ${st?st.components.length:0} server) · ${edges.length} tag-to-trigger links · ${steps.filter(s=>!s.skipped).length} real-visit steps`+(verified?` · ${run.verification.scenarios.filter(s=>s.executed).length} of ${run.verification.scenarios.length} verification scenarios executed.`:`. ${run.verification?.note||'Component verification did not run'}: statuses below show only what this one visit happened to exercise.`),
    stats:verified?[
      {label:'Verified',value:total('VERIFIED'),status:'VERIFIED',tone:'OBSERVED'},
      {label:'Failed',value:total('FAILED'),status:'FAILED',tone:'FAILED'},
      {label:'Blocked by missing configuration',value:total('BLOCKED BY MISSING CONFIGURATION'),status:'BLOCKED BY MISSING CONFIGURATION',tone:'PARTIAL'},
      {label:'Not verified',value:total('NOT OBSERVABLE IN PREVIEW')+total('NOT EXECUTED'),status:total('NOT EXECUTED')?'NOT EXECUTED':'NOT OBSERVABLE IN PREVIEW',tone:'NOT OBSERVED'},
    ]:[
      {label:'Tags fired',value:count('tag','OBSERVED'),status:'OBSERVED',family:'tag',tone:'OBSERVED'},
      {label:'Tags failed',value:failedTags.length,status:'FAILED',family:'tag',tone:'FAILED'},
      {label:'Tags not fired',value:count('tag','NOT OBSERVED'),status:'NOT OBSERVED',family:'tag',tone:'NOT OBSERVED'},
      {label:'Unflagged hits blocked',value:blockedTotal,tone:blockedTotal?'PARTIAL':''},
    ],
    audit:{...audit.summary,proposals:audit.proposals.map(p=>({...p,components:p.components.map(c=>({key:`${c.lane}:${c.kind}:${c.id}`,kind:c.kind,name:c.name}))}))},
    statuses:verified?VERIFIED_STATUSES:STATUSES,nodes,edges,steps,focusStep:focus,hasServer:!!run.target.server,findings,
    debugTraffic:run.debugTraffic||[],blocked:run.blockedBrowserHits||[],allowed:run.allowUnflagged||[],
    limitations:verified?[
      'Verification uses synthetic events with an artificial fixture, plus real clicks for events the site emits itself. GA4 hits are re-addressed to a test measurement ID, so acceptance by the real GA4 property is not shown.',
      'A tag is verified when it fired where its trigger matched, stayed silent elsewhere, its variables resolved to expected values and its request was answered. That is still not proof a vendor ingested the hit.',
      'Components blocked by placeholder IDs had their firing logic checked, but nothing can be said about real vendor accounts until the IDs are entered.',
      'Consent-denied behaviour was not tested: no tag has a consent requirement.',
      'Audit proposals are proposals. Events are judged "not emitted" from the start page and its scripts only.',
    ]:[
      'One real visit: page load, scroll and same-origin links. Forms, sign-in, cart, checkout and external links were not exercised, so tags for those events cannot fire here.',
      'A tag that fired is not proof the vendor accepted or ingested the hit. Response codes are shown where server Preview displays them.',
      'Variable values were not checked. Consent-denied behaviour was not tested.',
      'GA4 hits are debug-flagged but still count in reports unless the property has an active Developer traffic filter.',
      'For component-by-component coverage with positive and negative cases, run with --suite.',
    ],
  };
}

export async function renderPreviewReport(dir){
  const run=JSON.parse(await readFile(join(dir,'run.json'),'utf8'));
  const inventory=JSON.parse(await readFile(join(dir,'inventory.json'),'utf8'));
  const atlas=await readFile(join(here,'interactive-report.html'),'utf8');
  const css=atlas.slice(atlas.indexOf('<style>')+7,atlas.indexOf('</style>'));
  const template=await readFile(join(here,'preview-report.html'),'utf8');
  // Escape HTML delimiters in the embedded JSON; the page renders values through textContent only.
  const payload=buildPayload(run,inventory);
  // The run's other files, shown inside the report so it stays one self-contained page.
  payload.docs={markdown:await readFile(join(dir,'report.md'),'utf8').catch(()=>'The Markdown report was not written for this run.'),checks:run.checks||[],run:{...run,out:undefined}};   // out is a local path
  const encoded=JSON.stringify(payload).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
  const html=template.replace('/*ATLAS_CSS*/',()=>css).replace('__REPORT_DATA__',()=>encoded);
  await writeFile(join(dir,'report.html'),html);
  return join(dir,'report.html');
}

if(import.meta.url===`file://${process.argv[1]}`)console.log(await renderPreviewReport(process.argv[2]));
