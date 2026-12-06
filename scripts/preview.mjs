// Run GTM Preview mode for a site.
//
//   npm run preview -- https://example.com              checks, then live Preview with real traffic
//   npm run preview -- https://example.com --dry-run    checks only: Google sign-in, containers, drafts, tagging server
//   npm run preview:login                               Google sign-in (one time)
//
// Options: --steps=N (links to follow, default 6)  --web=GTM-XXXX  --server=GTM-XXXX|none
//          --web-workspace=<id|name>  --server-workspace=<id|name>  --out=<dir>
//          --journey-only  skip component verification (the visit and the audit still run)
//          --suite  run only the component verification suite, without the visit
//
// A full run has three parts: the real visit, verification of every tag, trigger, variable and client
// (synthetic events, isolated from the real GA4 property; needs a server container), and a container audit
// that proposes workspace cleanup. The audit only proposes; nothing in a workspace is changed.
//          --allow-unflagged=<meta,linkedin,openai,google-ads,google-ccm>  accept Preview hits without a debug flag to those vendors
//
// Debug traffic policy (fail closed): a run is refused while any vendor with a real account ID would receive
// Preview hits that are not debug-flagged, unless that vendor is named in --allow-unflagged. During the run, browser
// hits to vendors are aborted unless flagged or allowed, and the run stops if server Preview shows an unflagged hit.
//
// Real traffic: the live run is an ordinary visit to the site under Preview. Tags fire for real and vendors
// receive real (debug-flagged) hits. It never submits forms, never follows sign-in/cart/checkout links and
// never releases a container. Screenshots land in <out>/steps as each step finishes; <out>/live.html refreshes itself.
import {mkdir,writeFile} from 'node:fs/promises';
import {spawnSync,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {dirname,join,resolve} from 'node:path';
import {discover} from './live/discover.mjs';
import {openPreviewSession,scrub} from './live/preview-session.mjs';
import {rows,select,tab,readTags,readServerRequest} from './live/preview-ui.mjs';
import {login,AuthError} from './live/google-auth.mjs';
import {safeClick} from '../runtime/local/journeys.mjs';
import {pickJourneyLinks} from '../runtime/local/preview-target.mjs';
import {classifyHit,parseAllow,isAllowed,shouldBlockBrowserHit} from '../runtime/local/debug-flags.mjs';
import {renderLive,renderJourneyReport} from './report/journey-live.mjs';
import {inventoryFromDrafts} from './report/preview-report.mjs';
import {finalizePreview,loadVerification} from './report/finalize-preview.mjs';
import {ensureChrome} from '../runtime/local/chrome.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2);
const flag=name=>{const a=args.find(a=>a===`--${name}`||a.startsWith(`--${name}=`));return a===undefined?undefined:a.includes('=')?a.slice(a.indexOf('=')+1):true;};
const emit=o=>console.log(JSON.stringify(o));
const allow=parseAllow(flag('allow-unflagged'));

if(flag('login')){try{login();}catch(e){console.error(e.message);process.exit(1);}}
let site=args.find(a=>!a.startsWith('--'));
if(!site){if(flag('login'))process.exit(0);console.error('Usage: npm run preview -- <site-url> [--dry-run]');process.exit(2);}
if(!/^https?:\/\//.test(site))site='https://'+site;
const host=new URL(site).hostname;
const stamp=new Date().toISOString().replaceAll(':','-').slice(0,19);
const out=resolve(root,flag('out')||`reports/preview-${host}-${stamp}`);
await mkdir(join(out,'steps'),{recursive:true});

// 1. Dedicated Chrome (port 9222, ~/.gtm-preview-chrome). The launcher refuses any other listener and never restarts Chrome.
// Cross-platform; refuses a port 9222 that belongs to anything else, never restarts Chrome.
try{await ensureChrome();}catch(e){console.error(e.message);process.exit(1);}

// 2. Dry-run checks: sign-in, discovery, both drafts compile, Preview environments, tagging server.
let found;
try{found=await discover(site,{web:flag('web'),server:flag('server'),webWorkspace:flag('web-workspace'),serverWorkspace:flag('server-workspace'),allowUnflagged:allow});}
catch(e){
  const checks=e.checks||[{name:'Setup',status:'FAIL',detail:e instanceof AuthError?e.message:scrub(e.message)}];
  await writeFile(join(out,'check.json'),JSON.stringify({site,checks},null,2));
  for(const c of checks)emit({stage:'check',...c});
  console.error(`\nNot ready: ${checks.filter(c=>c.status==='FAIL').map(c=>c.detail).join(' ')}`);
  process.exit(1);
}
const {target,previews,checks,drafts,siteEmits}=found;
for(const c of checks)emit({stage:'check',...c});
await writeFile(join(out,'target.json'),JSON.stringify(target,null,2));
await writeFile(join(out,'check.json'),JSON.stringify({site,date:new Date().toISOString(),target,checks},null,2));
if(flag('dry-run')){emit({stage:'done',mode:'dry-run',out,ready:!checks.some(c=>c.status==='FAIL')});process.exit(checks.some(c=>c.status==='FAIL')?1:0);}
if(checks.some(c=>c.status==='FAIL')){console.error('Checks failed; not starting Preview.');process.exit(1);}

if(flag('suite')){
  // Synthetic events must never reach a real account unflagged: the gate above already refused unless allowed.
  const r=spawnSync('node',[join(root,'scripts/live/run-component-suite.mjs'),join(out,'suite'),`--target=${join(out,'target.json')}`,...(allow.length?[`--allow-unflagged=${allow.join(',')}`]:[])],{stdio:'inherit'});
  process.exit(r.status??1);
}

// 3. Live Preview with real traffic.
const steps=[],hits=[],blockedHits=[];   // hits: vendor, debug flag and step only; URLs and bodies are never stored
const run={site:target.site,start:target.start,date:new Date().toISOString(),target,checks,steps,status:'running',out};
const live=()=>writeFile(join(out,'live.html'),renderLive(run));
await live();
await writeFile(join(out,'inventory.json'),JSON.stringify(inventoryFromDrafts(drafts),null,2));   // identities only, no parameter values
emit({stage:'live',viewer:join(out,'live.html')});

let session,webSeen=0,serverSeen=0;
const isBuiltIn=t=>/^(Consent Initialization|Initialization|Container Loaded|DOM Ready|Window Loaded|Message)$/.test(t)||/^gtm\./.test(t);
const outgoing=list=>list.map(o=>{try{const u=new URL(o.url);const c=classifyHit({host:u.hostname,path:u.pathname,query:u.search.slice(1)});return {host:u.hostname,path:u.pathname.slice(0,60),status:o.status,placeholder:/YOUR_VALUE_HERE/.test(o.url),...(c?{vendor:c.vendor,debugFlagged:c.flagged}:{})};}catch{return null;}}).filter(Boolean);

function summarizeHits(list){
  const m=new Map();
  for(const h of list){const k=`${h.vendor}|${h.side}`;const v=m.get(k)||{vendor:h.vendor,side:h.side,flagged:0,unflagged:0,placeholder:0};v[h.flagged?'flagged':'unflagged']++;if(h.placeholder)v.placeholder++;m.set(k,v);}
  return [...m.values()];
}

async function capture(action,detail){
  const n=steps.length+1,pad=String(n).padStart(2,'0');
  await session.site.waitForTimeout(3500);
  const shots={site:`steps/${pad}-site.png`,web:`steps/${pad}-web.png`,...(session.server?{server:`steps/${pad}-server.png`}:{})};
  await session.site.screenshot({path:join(out,shots.site)});

  const newWeb=(await rows(session.web)).filter(r=>r.index>webSeen).sort((a,b)=>a.index-b.index);
  const webEvents=[];
  for(const r of newWeb){await select(session.web,r.index);const t=await readTags(session.web,{showNotFired:false});webEvents.push({index:r.index,event:r.title,fired:t.fired});}
  webSeen=Math.max(webSeen,...newWeb.map(r=>r.index));
  // Show the most telling event: the last named one with tags, else the last with tags, else the newest.
  const focusWeb=[...webEvents].reverse().find(e=>e.fired.length&&!isBuiltIn(e.event))||[...webEvents].reverse().find(e=>e.fired.length)||webEvents.at(-1);
  if(focusWeb){await select(session.web,focusWeb.index);await tab(session.web,'Tags');}
  await session.web.screenshot({path:join(out,shots.web)});

  const serverEvents=[];
  if(session.server){
    const newServer=(await rows(session.server)).filter(r=>r.index>serverSeen).sort((a,b)=>a.index-b.index);
    for(const r of newServer){
      await select(session.server,r.index);
      const req=await readServerRequest(session.server);
      const t=await readTags(session.server,{showNotFired:false});
      serverEvents.push({index:r.index,event:r.title,client:req.client||null,claimed:req.claimed,fired:t.fired,outgoing:[...outgoing(req.server).map(o=>({...o,side:'server'})),...outgoing(req.browser).map(o=>({...o,side:'browser'}))]});
    }
    serverSeen=Math.max(serverSeen,...newServer.map(r=>r.index));
    const focus=[...serverEvents].reverse().find(e=>e.fired.length)||serverEvents.at(-1);
    if(focus){await select(session.server,focus.index);await tab(session.server,'Tags');}
    await session.server.screenshot({path:join(out,shots.server)});
  }
  for(const e of serverEvents)for(const o of e.outgoing)if(o.side==='server'&&o.vendor)hits.push({step:n,side:'server',vendor:o.vendor,flagged:o.debugFlagged,placeholder:o.placeholder});
  // The browser cannot stop server-side requests; the dry-run gate should prevent this, so seeing one means stop now.
  const leaked=hits.filter(h=>h.step===n&&h.side==='server'&&!h.flagged&&!h.placeholder&&!isAllowed(h.vendor,allow));
  if(leaked.length)throw new Error(`Stopped: server Preview shows unflagged hits to ${[...new Set(leaked.map(h=>h.vendor))].join(', ')} that the policy does not allow`);
  const step={n,action,detail,url:(()=>{const u=new URL(session.site.url());return u.pathname+u.hash;})(),shots,web:webEvents,server:serverEvents,focus:{web:focusWeb?.event||null,server:serverEvents.at(-1)?.event||null}};
  steps.push(step);await live();
  const unflagged=[...new Set(hits.filter(h=>h.step===n&&!h.flagged).map(h=>`${h.vendor} (${h.side}${h.placeholder?', no real account ID':''})`))];
  emit({stage:'step',n,action,url:step.url,unflaggedHits:unflagged,webEvents:webEvents.map(e=>e.event),webTagsFired:[...new Set(webEvents.flatMap(e=>e.fired.map(f=>f.name)))],serverEvents:serverEvents.map(e=>e.event),serverTags:[...new Set(serverEvents.flatMap(e=>e.fired.map(f=>`${f.name}${f.status?` (${f.status})`:''}`)))],screenshots:Object.fromEntries(Object.entries(shots).map(([k,v])=>[k,join(out,v)]))});
}

try{
  session=await openPreviewSession({previews,out,target,beforeReload:async({site:page})=>{
    // Policy: vendor hits from the browser leave only when debug-flagged (GA4 _dbg=1) or explicitly allowed.
    await page.route('**/*',route=>{const r=route.request();let u;try{u=new URL(r.url());}catch{return route.fallback();}
      // gtag hands hits to a service worker whose requests cannot be intercepted (and which replays blocked hits later).
      // Without its frame, hits go out through fetch, where the policy can see them.
      if(/\/_\/service_worker\//.test(u.pathname))return route.abort('blockedbyclient');
      const hit={host:u.hostname,path:u.pathname,query:u.search.slice(1)+'&&'+(r.postData()||''),resourceType:r.resourceType()};
      if(shouldBlockBrowserHit(hit,allow)){blockedHits.push({step:steps.length+1,vendor:classifyHit(hit).vendor});return route.abort('blockedbyclient');}
      return route.fallback();});
    page.on('request',r=>{try{const u=new URL(r.url());const c=classifyHit({host:u.hostname,path:u.pathname,query:u.search.slice(1)+'&&'+(r.postData()||''),resourceType:r.resourceType()});if(c&&(c.flagged||isAllowed(c.vendor,allow)))hits.push({step:steps.length+1,side:'browser',vendor:c.vendor,flagged:c.flagged,placeholder:c.noAccount||/YOUR_VALUE_HERE/.test(r.url()+(r.postData()||''))});}catch{}});
    // A real visit, but never a submitted form.
    await page.addInitScript(()=>{document.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();},true);HTMLFormElement.prototype.submit=function(){throw Error('Preview run forbids form submission')};HTMLFormElement.prototype.requestSubmit=HTMLFormElement.prototype.submit;});
  }});
  run.serverSawPageView=session.serverSawPageView;
  emit({stage:'connected',web:target.web.id,server:target.server?.id||null,serverSawPageView:session.serverSawPageView});
  await capture('Page load','Tag Assistant connected first, server Preview attached second, then the page was reloaded.');

  await session.site.evaluate(async()=>{for(let i=1;i<=4;i++){window.scrollTo({top:document.body.scrollHeight*i/4});await new Promise(r=>setTimeout(r,500));}});
  await capture('Scroll to bottom','Scrolled the page in four steps.');
  await session.site.evaluate(()=>window.scrollTo({top:0}));

  const origin=new URL(session.site.url()).origin,start=session.site.url();
  const links=pickJourneyLinks(await session.site.evaluate(()=>[...document.querySelectorAll('a[href]')].filter(a=>a.getClientRects().length).map(a=>({href:a.getAttribute('href'),text:(a.innerText||a.getAttribute('aria-label')||'').trim().replace(/\s+/g,' ').slice(0,60),nav:!!a.closest('nav,header'),blank:a.target==='_blank',download:a.hasAttribute('download')}))),{origin,start,max:Number(flag('steps')||6)});
  emit({stage:'plan',links:links.map(l=>l.text||l.key)});
  for(const link of links){
    if(session.site.url()!==start){await session.site.goBack({waitUntil:'domcontentloaded'}).catch(()=>null);if(new URL(session.site.url()).pathname!==new URL(start).pathname)await session.site.goto(start,{waitUntil:'domcontentloaded'});await session.site.waitForTimeout(1500);}
    const marked=await session.site.evaluate(({href,text})=>{document.querySelectorAll('[data-gp-target]').forEach(e=>e.removeAttribute('data-gp-target'));const a=[...document.querySelectorAll('a[href]')].find(a=>a.getClientRects().length&&a.getAttribute('href')===href&&(a.innerText||a.getAttribute('aria-label')||'').trim().replace(/\s+/g,' ').slice(0,60)===text);if(a)a.setAttribute('data-gp-target','');return !!a;},link);
    if(!marked){steps.push({n:steps.length+1,action:`Click "${link.text||link.key}"`,skipped:'Link no longer on the page'});continue;}
    try{await safeClick(session.site,{selector:'[data-gp-target]'},origin);await capture(`Click "${link.text||link.key}"`,`Followed ${link.key}`);}
    catch(e){steps.push({n:steps.length+1,action:`Click "${link.text||link.key}"`,skipped:scrub(e.message)});await live();}
  }
  run.status='complete';
}catch(e){run.status='stopped';run.error=scrub(e.message);emit({stage:'error',error:run.error});}
finally{
  if(session)await session.close();
  run.finished=new Date().toISOString();
  run.debugTraffic=summarizeHits(hits);
  run.blockedBrowserHits=Object.entries(blockedHits.reduce((m,h)=>(m[h.vendor]=(m[h.vendor]||0)+1,m),{})).map(([vendor,count])=>({vendor,count}));
  run.allowUnflagged=allow;
}

// 4. Verify every component. Runs after the visit so its synthetic events never mix with the real ones.
if(run.status==='complete'&&!flag('journey-only')){
  if(!target.server)run.verification={status:'skipped',note:'Component verification needs a server container; this site is web-only.'};
  else{
    run.verification={status:'running',done:0,total:null,current:null};await live();
    emit({stage:'verify',status:'started'});
    const child=spawn('node',[join(root,'scripts/live/run-component-suite.mjs'),join(out,'suite'),`--target=${join(out,'target.json')}`,...(allow.length?[`--allow-unflagged=${allow.join(',')}`]:[])],{stdio:['ignore','pipe','pipe']});
    let stderr='';child.stderr.on('data',d=>stderr+=d);
    for await(const line of createInterface({input:child.stdout})){
      let o;try{o=JSON.parse(line);}catch{continue;}
      if(o.stage==='page_load'||o.stage==='scenario'){run.verification.done++;run.verification.current=o.id||'page_load';await live();emit({stage:'verify',scenario:run.verification.current,done:run.verification.done});}
    }
    const code=await new Promise(r=>child.on('close',r));
    run.verification=await loadVerification(join(out,'suite'),drafts)||{status:'failed',note:scrub(stderr.trim().split('\n').pop()||`Verification exited with code ${code}`)};
    emit({stage:'verify',status:run.verification.status,byStatus:run.verification.summary?.byStatus,note:run.verification.note});
  }
}

// 5. Container audit and the finished report. The audit proposes workspace changes; it applies none.
const finalReport=await finalizePreview(out,run,{drafts,siteEmits}).catch(e=>{emit({stage:'error',error:'report: '+scrub(e.message)});return null;});
emit({stage:'audit',proposals:run.audit?.proposals.map(p=>`${p.action}: ${p.lane} — ${p.title}`)});
emit({stage:'done',mode:'live',finalReport,blockedBrowserHits:run.blockedBrowserHits,status:run.status,steps:steps.length,verification:run.verification?.status||'not run',proposals:run.audit?.summary.proposals,out,report:finalReport||join(out,'report.md'),markdown:join(out,'report.md'),viewer:join(out,'live.html')});
process.exit(run.status==='complete'?0:1);
