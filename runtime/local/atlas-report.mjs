// report.html for the single-page and demo runs, in the same design as the full Preview
// report (scripts/report/preview-report.html): steps with screenshots, a tag explorer,
// findings and the run's limits. Inputs are the run's already-redacted evidence and result.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {STATUSES} from '../../scripts/report/preview-report.mjs';

const REPORT_DIR=fileURLToPath(new URL('../../scripts/report/',import.meta.url));

// What each finding means and what to do about it, in plain words.
const FINDING={
 expected_event_missing:['A click did not send the event the journey expects',e=>`Expected "${e.expected}".`,'Check the trigger and the dataLayer push for that click.'],
 parameters_missing:['A tracking request lacked a required field',e=>`${e.event} is missing ${[].concat(e.missing||[]).join(', ')}.`,'Add the field to the tag or to the dataLayer push.'],
 request_failed:['A tracking request failed',e=>`${e.event||'A request'} ${e.failed?'did not complete':`returned HTTP ${e.status}`}.`,'Check the endpoint, an ad blocker or the vendor\'s response.'],
 duplicate_hits:['The same request was sent more than once',e=>`${[].concat(e.payload||[]).filter(Boolean).join(' ')} was sent ${e.count||'several'} times.`,'Look for two tags or two triggers doing the same job.'],
 page_error:['The page logged a JavaScript error',e=>String(e.message||'').slice(0,200),'Check whether a Custom HTML tag causes it.'],
 llm_stream_incomplete:['An AI chat response ended early',()=> 'A streamed response did not finish.','Check the chat endpoint.'],
 blocked_by_consent:['An event needed consent that was denied',e=>`${e.event||'An event'} was held back by consent.`,'Expected when consent is denied; check it fires once consent is given.'],
 tag_fired_nothing_sent:['A tag fired but sent nothing',e=>`${e.tag||'A tag'} fired with no request.`,'Check the tag\'s configuration and IDs.'],
 unobservable:['A tag only fires on the live container',e=>`${e.tag||'A tag'} is live-only.`,'Informational.'],
};

export function atlasPayload({result,evidence={},status,verdict,site,shots={},workspaceTags=[],canarySeen=false,when=new Date()}){
 const stepIds=[...new Set([...(evidence.steps||[]).map(s=>s.id),...(evidence.hits||[]).map(h=>h.step),...(evidence.events||[]).map(e=>e.step)].filter(Boolean))];
 if(evidence.hits?.some(h=>h.step==='initial')||evidence.events?.some(e=>e.step==='initial'))stepIds.splice(stepIds.indexOf('initial'),1),stepIds.unshift('initial');
 const tags=result.tags||[];
 const steps=stepIds.map((id,i)=>{
  const action=(evidence.steps||[]).find(s=>s.id===id);
  const events=(evidence.events||[]).filter(e=>e.step===id&&e.frame!=='iframe');
  const fired=tags.filter(t=>t.step===id&&t.fired).map(t=>({name:t.tag}));
  const web=events.map(e=>({event:e.event,fired:[]}));
  if(fired.length)(web[0]||web[web.push({event:'Tag Assistant',fired:[]})-1]).fired.push(...fired);
  for(const h of (evidence.hits||[]).filter(h=>h.step===id))web.push({event:`${h.vendor} ${h.event||'hit'}`,fired:[{name:`request ${h.failed?'failed':`HTTP ${h.status??'?'}`}`}]});
  return {n:i+1,action:id==='initial'||id==='page-1'?'Page load':/^page-\d+$/.test(id)?`Page ${id.slice(5)}`:action?`${action.type==='click'?'Click':'Visit'} "${id}"`:id,detail:action?.selector||'',url:'',shots:shots[id]?{site:shots[id]}:{},web,server:[]};
 });
 const byTag=new Map();for(const t of tags){const m=byTag.get(t.tag)||{fired:new Set(),seen:new Set(),liveOnly:false};m.seen.add(t.step);if(t.fired)m.fired.add(t.step);if(t.liveOnly)m.liveOnly=true;byTag.set(t.tag,m);}
 const stepNo=id=>stepIds.indexOf(id)+1;
// The workspace's own tags (names only) when the run knows them: the canary is the one this run can prove.
 for(const t of workspaceTags)if(!byTag.has(t.name))byTag.set(t.name,{fired:new Set(t.name==='ZZ - Preview Canary'&&canarySeen?[stepIds[0]||'page-1']:[]),seen:new Set(),liveOnly:false,paused:t.paused,unknown:!(t.name==='ZZ - Preview Canary'&&canarySeen)});
 const nodes=[...byTag].map(([name,m])=>({kind:'tag',id:name,name,type:'',lane:'web',key:`web:tag:${name}`,firingTriggerIds:[],proposed:[],
  status:m.fired.size?'OBSERVED':m.unknown&&!m.paused?'NOT TESTED':'NOT OBSERVED',steps:[...m.fired].map(stepNo).filter(Boolean),
  evidence:m.paused?'Paused in this workspace.':m.unknown?'Not tracked on this run: a single-page run reads the page\'s requests, not which tags fired. Run the full preview to check every tag.':m.fired.size?`Fired on step ${[...m.fired].map(stepNo).join(', ')}. Firing does not prove a vendor accepted the hit.`:m.liveOnly?'Fires only on the live container.':'Did not fire during this run. Not a defect by itself: its trigger may not have been exercised.'}));
 const findings=(result.findings||[]).map(f=>{const [title,detail,next]=FINDING[f.kind]||[f.kind,e=>JSON.stringify(e).slice(0,200),'See the guide.'];
  return {title:`${title} (step ${stepNo(f.step)||f.step})`,tone:f.disposition?'PARTIAL':'FAIL',evidence:detail(f.evidence||{})+(f.disposition?` Marked ${f.disposition.status}.`:''),next};});
 const vendors=new Map();for(const h of evidence.hits||[]){const v=vendors.get(h.vendor)||{vendor:h.vendor,side:'browser',flagged:0,unflagged:0,placeholder:0};v.unflagged++;vendors.set(h.vendor,v);}
 const ok=result.status==='PASS'&&(!verdict||verdict.ok);
 return {
  flow:status?'Web Preview → real visit, no server container.':'Built-in test site → scripted clicks.',
  identity:`${site||'built-in test site'}${status?.container?` · web ${status.container}${status.workspaceId?` (workspace ${status.workspaceId})`:''}`:''} · ${when.toISOString().slice(0,16).replace('T',' ')} UTC`,
  verdict:{text:`${result.status} · ${(result.findings||[]).length} FINDINGS${verdict?` · ${verdict.ok?'PREVIEW CONFIRMED':'PREVIEW NOT CONFIRMED'}`:''}`,tone:ok?'PASS':'FAIL'},
  headline:verdict?[verdict.text,ok?'No findings on this page.':'Here is what to look at.']:[ok?'No findings.':`${(result.findings||[]).length} findings.`,'This is the built-in test site, seeded with known problems.'],
  summary:`${steps.length} steps · ${nodes.length} tags reported · ${(evidence.hits||[]).length} tracking requests recorded. This run checks what the page sent; for every tag, trigger, variable and the server container, run the full preview.`,
  stats:[
   {label:'Tags fired',value:nodes.filter(n=>n.status==='OBSERVED').length,status:'OBSERVED',family:'tag',tone:'OBSERVED'},
   {label:'Tags not fired',value:nodes.filter(n=>n.status==='NOT OBSERVED').length,status:'NOT OBSERVED',family:'tag',tone:'NOT OBSERVED'},
   {label:'Requests',value:(evidence.hits||[]).length,tone:''},
   {label:'Findings',value:(result.findings||[]).length,tone:(result.findings||[]).length?'FAILED':'OBSERVED'},
  ],
  audit:{proposals:[],componentsTouched:0},statuses:STATUSES,nodes,edges:[],steps,focusStep:0,hasServer:false,findings,
  debugTraffic:[...vendors.values()],blocked:[],allowed:[],
  limitations:[
   'This run records what one page or one journey sent. It does not check every tag, trigger and variable, and it does not look at a server container: run the full preview for that.',
   'A tag that fired is not proof the vendor accepted the hit.',
   'Variable values and consent-denied behaviour were not checked unless a journey asked for them.',
  ],
 };
}

export async function atlasReport({markdown='',...input}){
 const atlas=await readFile(REPORT_DIR+'interactive-report.html','utf8');
 const template=await readFile(REPORT_DIR+'preview-report.html','utf8');
 const payload=atlasPayload(input);
 payload.docs={markdown,checks:[],run:{site:input.site,status:input.result.status,findings:input.result.findings}};
 const encoded=JSON.stringify(payload).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
 return template.replace('/*ATLAS_CSS*/',()=>atlas.slice(atlas.indexOf('<style>')+7,atlas.indexOf('</style>'))).replace('__REPORT_DATA__',()=>encoded);
}

// Screenshots taken in memory (step id -> PNG) written to <out>/steps; returns step id -> relative path.
export async function writeShots(out,shots={}){
 const files={};let n=0;
 for(const [id,png] of Object.entries(shots)){if(!png)continue;n++;await mkdir(`${out}/steps`,{recursive:true});
  const name=`steps/${String(n).padStart(2,'0')}-${String(id).replace(/[^\w-]/g,'_').slice(0,40)}.png`;await writeFile(`${out}/${name}`,png);files[id]=name;}
 return files;
}
