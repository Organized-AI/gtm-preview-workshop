// Component-by-component live Preview suite. Web Preview first, server Preview second, then one
// scenario per trigger. Never publishes, never edits a workspace, never submits a form.
// Usage: node scripts/live/run-component-suite.mjs [reports/dir]
import {mkdir,writeFile} from 'node:fs/promises';
import {fetchDrafts,openPreviewSession,scrub,TARGET as DEFAULT_TARGET} from './preview-session.mjs';
import {buildPlan,evaluate,isPlaceholder,isPreGuardHit} from '../../runtime/local/component-suite.mjs';
import {renderReport} from '../report/component-report.mjs';
import {safeClick} from '../../runtime/local/journeys.mjs';
import {rows,select,tab,readTags,readServerRequest} from './preview-ui.mjs';
import {readFileSync} from 'node:fs';
import {unflaggedVendorTags,gateUnflagged,parseAllow} from '../../runtime/local/debug-flags.mjs';

// Events the site emits itself, and the control that makes it emit them. Order matters: the home-page controls go first.
const SITE_INTERACTIONS=[{event:'self_check_result',selector:'#c3'},{event:'cta_click',selector:'[data-cta="hero_cohort"]'},{event:'tab_view',selector:'#nav-services'}];

// --target=<file> runs against a target resolved by scripts/preview.mjs; default is the original site.
const targetFile=process.argv.find(a=>a.startsWith('--target='))?.slice(9);
const TARGET=targetFile?JSON.parse(readFileSync(targetFile,'utf8')):DEFAULT_TARGET;
if(!TARGET.server)throw Error('The component suite needs a server container; this target is web-only.');
const only=process.argv.find(a=>a.startsWith('--only='))?.slice(7).split(',');
const out=process.argv.slice(2).find(a=>!a.startsWith('--'))||'reports/component-suite-'+new Date().toISOString().replaceAll(':','-').slice(0,19);
await mkdir(out,{recursive:true});
const AUDIT_TID='G-AUDIT00000';           // unallocated: synthetic GA4 events must never reach the real property
const SECRET=/token|secret|api.?key|password/i;
const siteHost=new URL(TARGET.site).hostname;

const {drafts,previews}=await fetchDrafts(TARGET);
// Synthetic events must never reach a real account without a debug flag. Refuse unless explicitly allowed.
const gate=gateUnflagged(unflaggedVendorTags(drafts),parseAllow(process.argv.find(a=>a.startsWith('--allow-unflagged='))?.slice(18)));
if(gate.blocked.length){console.error(`Refused: synthetic events would reach real accounts without a debug flag: ${gate.blocked.map(v=>`${v.vendor} via ${v.lane} "${v.tag}"`).join('; ')}. See npm run preview:check.`);process.exit(1);}
const plan=buildPlan(drafts,{interactions:SITE_INTERACTIONS});
if(only){plan.scenarios=plan.scenarios.filter((s,i)=>i===0||only.includes(s.id));plan.partial=true;}   // partial runs stay INCOMPLETE by construction
const realTid=(drafts.web.variable||[]).map(v=>v.parameter?.find(p=>p.key==='value')?.value).find(v=>/^G-/.test(v||''));
const observations={date:new Date().toISOString(),site:TARGET.site,scenarios:[],web:[],server:[],egress:[],pushes:{},guard:{auditTid:AUDIT_TID,rewritten:0,mocked:0,serviceWorkerBlocked:0,leaks:[]},page:null};
let current='pre_guard',serverSeen=0;

const describe=(url,extra={})=>{
  const u=new URL(url);const q=u.searchParams;
  return {scenario:current,host:u.hostname,path:u.pathname.slice(0,90),firstParty:u.hostname===siteHost,event:q.get('en')||q.get('event')||q.get('ev')||q.get('event_name')||undefined,tid:q.get('tid')||undefined,eventId:q.get('eid')||undefined,placeholder:isPlaceholder(u.href),...extra};
};
const session=await openPreviewSession({previews,out,target:TARGET,beforeReload:async({site,server,context,unroutes})=>{
  // Hits from the initial Preview page load predate the guard; they are a real page view, not part of the suite.
  await server.waitForTimeout(2500);
  serverSeen=Math.max(0,...(await rows(server)).map(r=>r.index));
  // Guard 1: gtag hands hits to a service worker Playwright cannot intercept; block its iframe so hits use fetch.
  const sw=/\/_\/service_worker\//;
  const blockSw=route=>{observations.guard.serviceWorkerBlocked++;return route.abort();};
  await context.route(sw,blockSw);unroutes.push(()=>context.unroute(sw,blockSw));
  // Guard 2: GA4 hits. First-party hits continue with an unallocated measurement ID; direct hits are answered locally.
  const ga=/\/g\/collect/;
  const guardGa=async route=>{
    const u=new URL(route.request().url());
    if(!u.searchParams.get('tid'))return route.continue();
    if(u.hostname!==siteHost){observations.guard.mocked++;observations.egress.push(describe(u.href,{status:204,mocked:true}));return route.fulfill({status:204,body:'',headers:{'access-control-allow-origin':TARGET.site,'access-control-allow-credentials':'true'}});}
    u.searchParams.set('tid',AUDIT_TID);observations.guard.rewritten++;
    return route.continue({url:u.href});
  };
  await context.route(ga,guardGa);unroutes.push(()=>context.unroute(ga,guardGa));
  await site.addInitScript(()=>{window.__auditPushes=[];const dl=window.dataLayer=window.dataLayer||[];const push=dl.push;dl.push=function(...items){for(const x of items)if(x&&Object.getPrototypeOf(x)===Object.prototype){try{window.__auditPushes.push(JSON.parse(JSON.stringify(x)));}catch{}}return push.apply(this,items);};document.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();},true);HTMLFormElement.prototype.submit=function(){throw Error('Audit forbids submission')};HTMLFormElement.prototype.requestSubmit=HTMLFormElement.prototype.submit;});
  const interesting=u=>u.hostname!==siteHost?!/tagassistant|gstatic|googletagmanager|fonts\.|stapecdn|stape\.io/.test(u.hostname):/\/collection\/(data|g\/collect)/.test(u.pathname);
  site.on('response',r=>{try{const u=new URL(r.url());if(!interesting(u)||/\.(js|json|css|woff2?)$/.test(u.pathname)||(u.hostname!==siteHost&&/\/g\/collect/.test(u.pathname)))return;const e=describe(r.url(),{status:r.status()});
    if(/\/data$/.test(u.pathname)){try{const body=JSON.parse(Buffer.from(u.searchParams.get('dtdc')||'','base64').toString('utf8'));e.sentKeys=Object.keys(body).filter(k=>!k.startsWith('_'));e.eventId=body.event_id;}catch{}}
    observations.egress.push(e);}catch{}});
  site.on('requestfailed',r=>{try{const u=new URL(r.url());if(interesting(u)&&!sw.test(u.pathname))observations.egress.push(describe(r.url(),{failed:true}));}catch{}});
  current='page_load';
}});

const {web,server,site}=session;
const settle=ms=>site.waitForTimeout(ms);
async function readVariables(page,configured){
  await tab(page,'Variables');
  const list=await page.evaluate(()=>[...document.querySelectorAll('.gtm-debug-variable-table-row')].filter(e=>e.getClientRects().length).map(r=>{const c=[...r.querySelectorAll('td')].map(td=>td.innerText.trim());return {name:c[0],type:c[2],value:c[3]};}));
  const variables={};
  for(const v of list){
    // A real credential must never be written to a report; record only whether it equals the draft value.
    if(SECRET.test(v.name)&&!isPlaceholder(v.value))variables[v.name]={type:v.type,redacted:true,matchesConfigured:configured.get(v.name)!==undefined&&v.value.replace(/["'\s]/g,'')===String(configured.get(v.name)).replace(/["'\s]/g,'')};
    else variables[v.name]={type:v.type,value:v.value.slice(0,600)};
  }
  return variables;
}
const configured=lane=>new Map((drafts[lane].variable||[]).filter(v=>v.type==='c').map(v=>[v.name,v.parameter?.find(p=>p.key==='value')?.value]));
const modelKeys=new Set(['event',...(drafts.web.variable||[]).filter(v=>v.type==='v').map(v=>v.parameter.find(p=>p.key==='name').value.split('.')[0])]);
const eventDataKeys=[...new Set((drafts.server.variable||[]).filter(v=>v.type==='ed').map(v=>v.parameter.find(p=>p.key==='keyPath').value))];

async function captureWeb(scenario,title){
  const entry=(await rows(web)).find(r=>r.title===title);   // newest first
  if(!entry)return false;
  await select(web,entry.index);
  const tags=await readTags(web);
  observations.web.push({scenario:scenario.id,kind:scenario.kind,event:scenario.event,title,...tags,variables:await readVariables(web,configured('web'))});
  return true;
}
const guardedPages=new Set(),suspects=[];
async function captureServer(scenario){
  const fresh=(await rows(server)).filter(r=>r.index>serverSeen).sort((a,b)=>a.index-b.index);
  for(const entry of fresh){
    serverSeen=Math.max(serverSeen,entry.index);
    const query=new URLSearchParams(entry.request.split('?')[1]||'');
    const requestPath=/^collect\?/.test(entry.request)?'/g/collect':'/'+entry.request.split('?')[0];
    const realTid=!!query.get('tid')&&query.get('tid')!==AUDIT_TID,pageId=query.get('_p')||'';
    if(query.get('tid')===AUDIT_TID&&pageId)guardedPages.add(pageId);
    // A real-ID hit during page load is judged after the loop: the page that was open before the guard sends
    // its own user_engagement while it unloads. That is the real visit's hit, not one of the suite's.
    if(realTid)suspects.push({scenario:scenario.id,event:entry.title,stage:'incoming',pageId});
    await select(server,entry.index);
    const request=await readServerRequest(server);
    const outgoing=[];
    for(const [side,list] of [['server',request.server],['browser',request.browser]])for(const o of list){try{
      const e=describe(o.url,{scenario:scenario.id,status:side==='browser'&&!o.status?200:o.status,side});delete e.firstParty;
      if(e.tid&&e.tid!==AUDIT_TID&&/google-analytics|analytics\.google/.test(e.host))suspects.push({scenario:scenario.id,event:entry.title,stage:'outgoing',pageId});
      outgoing.push(e);}catch{}}
    const tags=await readTags(server);
    const variables=await readVariables(server,configured('server'));
    await tab(server,'Event Data');
    const all=await server.evaluate(()=>Object.fromEntries([...document.querySelectorAll('tr')].filter(r=>r.getClientRects().length&&r.querySelectorAll('td').length===2).map(r=>[...r.querySelectorAll('td')].map(td=>td.innerText.trim()))));
    const eventData=Object.fromEntries(eventDataKeys.filter(k=>k in all).map(k=>[k,all[k].slice(0,400)]));
    observations.server.push({scenario:scenario.id,kind:scenario.kind,event:entry.title,title:`${entry.title} via ${request.client||'no client'}`,client:request.client||'',claimed:request.claimed,requestPath,sentEvent:query.get('en')||query.get('event')||undefined,...tags,variables,eventData,eventDataKeys:Object.keys(all).sort(),outgoing});
  }
  for(const x of suspects.splice(0)){
    const {pageId,...leak}=x;
    if(isPreGuardHit({scenario:x.scenario,pageId,guardedPages}))(observations.guard.preGuard||=[]).push(leak);else observations.guard.leaks.push(leak);
  }
  return fresh.length;
}

let failure;
try{
  await settle(5000);
  observations.page=await site.evaluate(()=>({url:location.href,hostname:location.hostname,path:location.pathname,referrer:document.referrer}));
  const first=plan.scenarios[0];
  for(const label of first.labels)await captureWeb(first,label);
  await captureServer(first);
  observations.scenarios.push({id:first.id,executed:true,description:first.description});
  // Fail closed: synthetic events run only once a guarded GA4 hit has been seen arriving with the audit ID.
  const guarded=observations.server.filter(r=>r.requestPath==='/g/collect');
  const guardOk=observations.guard.rewritten>0&&guarded.length>0&&!observations.guard.leaks.length;
  observations.guard.verified=guardOk;
  console.log(JSON.stringify({stage:'page_load',webEvents:observations.web.length,serverEvents:observations.server.length,guardVerified:guardOk}));
  for(const scenario of plan.scenarios.slice(1)){
    if(!guardOk){observations.scenarios.push({id:scenario.id,executed:false,reason:'GA4 delivery guard was not verified; synthetic events were withheld.'});continue;}
    try{
      current=scenario.id;
      // Reset only before fixture pushes: a null parent makes nested lookups read false, which would spoil the clean-model control event.
      const before=await site.evaluate(()=>window.__auditPushes.length);
      if(scenario.kind==='click')await safeClick(site,{selector:scenario.selector},TARGET.site);
      else await site.evaluate(({event,payload})=>{if(Object.keys(payload).length)window.dataLayer.push({ecommerce:null,user_data:null,ecomm_pagetype:null});window.dataLayer.push({event,...payload});},scenario);
      await web.locator('.message-list__title span[title="'+scenario.event+'"]').first().waitFor({timeout:10000});
      await settle(4500);
      observations.pushes[scenario.id]=(await site.evaluate(n=>window.__auditPushes.slice(n),before)).map(p=>Object.fromEntries(Object.entries(p).filter(([k])=>modelKeys.has(k))));
      await captureWeb(scenario,scenario.event);
      let serverEvents=await captureServer(scenario);
      const expectedServer=observations.egress.some(e=>e.scenario===scenario.id&&e.firstParty);
      for(let i=0;i<4&&expectedServer&&!serverEvents;i++){await settle(2500);serverEvents=await captureServer(scenario);}
      if(expectedServer&&!serverEvents)await server.screenshot({path:`${out}/server-missing-${scenario.id}.png`});
      observations.scenarios.push({id:scenario.id,executed:true,description:scenario.description});
      console.log(JSON.stringify({stage:'scenario',id:scenario.id,serverEvents,leaks:observations.guard.leaks.length}));
      if(observations.guard.leaks.length){failure='A GA4 hit carried the real measurement ID; remaining synthetic scenarios were stopped.';break;}
    }catch(e){observations.scenarios.push({id:scenario.id,executed:false,reason:scrub(e.message)});}
  }
  for(const s of plan.scenarios)if(!observations.scenarios.some(o=>o.id===s.id))observations.scenarios.push({id:s.id,executed:false,reason:failure||'Run stopped before this scenario.'});
  await web.screenshot({path:out+'/web-final.png'});await server.screenshot({path:out+'/server-final.png'});
}catch(e){failure=scrub(e.message);for(const s of plan.scenarios)if(!observations.scenarios.some(o=>o.id===s.id))observations.scenarios.push({id:s.id,executed:false,reason:failure});}
finally{await session.close();}

const sanitizedDraft=lane=>({publicId:TARGET[lane].id,workspace:TARGET[lane].workspace,draftHash:drafts[lane].draftHash,counts:Object.fromEntries(['tag','trigger','variable','client','builtInVariable'].map(k=>[k,(drafts[lane][k]||[]).length]))});
const verdict=evaluate({drafts,plan,observations});
const result={date:observations.date,site:TARGET.site,webContainer:TARGET.web.id,serverContainer:TARGET.server.id,draftIdentity:drafts.web.draftHash+':'+drafts.server.draftHash,drafts:{web:sanitizedDraft('web'),server:sanitizedDraft('server')},order:['web Preview connected','server Preview attached','component scenarios'],published:false,fixesApplied:false,realMeasurementId:realTid,runError:failure||null,partial:!!plan.partial,plan:plan.scenarios.map(({payload,...s})=>({...s,payload:payload&&Object.keys(payload).length?'fixture':{}})),scenarios:observations.scenarios,guard:observations.guard,...verdict};
await writeFile(out+'/observations.json',JSON.stringify(observations,null,2));
await writeFile(out+'/result.json',JSON.stringify(result,null,2));
await writeFile(out+'/report.md',renderReport(result,observations));
console.log(JSON.stringify({stage:'done',out,readiness:result.readiness,coverage:result.coverage,byStatus:result.summary.byStatus,runError:result.runError}));
