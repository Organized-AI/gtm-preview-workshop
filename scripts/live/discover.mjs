// Resolve "<site>" to the GTM containers the signed-in user can preview, and verify each one.
// Side-effect free: the site probe blocks every beacon, pixel and XHR, and the only GTM write is
// quick_preview (a throwaway compile of the workspace draft used by Preview itself).
import {chromium} from 'playwright-core';
import {assertDedicatedChrome} from '../../runtime/local/safety.mjs';
import {gtmIdsFrom,loaderFrom,draftUrls,pickServerContainer,pickWorkspace,maskEmail} from '../../runtime/local/preview-target.mjs';
import {accessToken,tokenInfo,gtmApi,AuthError} from './google-auth.mjs';
import {previewLane} from './preview-session.mjs';
import {unflaggedVendorTags,gateUnflagged,VENDOR_KEYS} from '../../runtime/local/debug-flags.mjs';
import {emittedEvents} from '../../runtime/local/container-audit.mjs';

// Load the page once to learn which containers it runs and which script loads each.
export async function probeSite(site){
  assertDedicatedChrome();
  const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
  const page=await browser.contexts()[0].newPage();
  const scripts=[],blocked={count:0},code=[];   // code: the site's own script text, kept in memory for the audit only
  try{
    await page.route('**/*',route=>{
      const req=route.request(),type=req.resourceType();
      const subframe=type==='document'&&req.frame()!==page.mainFrame();
      // Only page documents, scripts and styles load. Hits, pixels and service-worker frames never leave.
      if(subframe||!['document','script','stylesheet','font'].includes(type)||req.method()!=='GET'){blocked.count++;return route.abort();}
      return route.continue();
    });
    page.on('response',async r=>{
      if(r.request().resourceType()!=='script')return;
      try{const body=await r.text();if(/google_tag_manager/.test(body)){const ids=gtmIdsFrom(body);if(ids.length)scripts.push({url:r.url(),ids});}
        else if(new URL(r.url()).hostname===new URL(site).hostname.replace(/^www\./,'')||new URL(r.url()).hostname===new URL(page.url()).hostname)code.push(body);}catch{}
    });
    const response=await page.goto(site,{waitUntil:'domcontentloaded',timeout:45000});
    await page.waitForTimeout(4000);
    const runtime=await page.evaluate(()=>Object.keys(window.google_tag_manager||{}));
    const html=await page.content();
    return {sources:[html,...code].join('\n'),status:response?.status()??null,finalUrl:page.url(),ids:gtmIdsFrom(runtime,html,scripts.map(s=>s.ids)),scripts,blockedRequests:blocked.count};
  }finally{await page.close().catch(()=>{});await browser.close();}
}

async function reachable(url){
  for(const path of ['/healthz','/healthy','']){
    try{const r=await fetch(url.replace(/\/+$/,'')+path,{redirect:'manual',signal:AbortSignal.timeout(8000)});if(r.status<500)return {ok:true,status:r.status,path:path||'/'};}catch{}
  }
  return {ok:false};
}

// Returns {target, drafts, previews, checks}. previews hold Preview tokens: keep them in memory only.
export async function discover(site,{web:webId,server:serverId,webWorkspace,serverWorkspace,allowUnflagged=[]}={}){
  const checks=[];
  const check=(name,status,detail)=>{checks.push({name,status,detail});return status;};
  const fail=(name,detail)=>{check(name,'FAIL',detail);const e=new Error(detail);e.checks=checks;throw e;};

  let token;
  try{token=accessToken();const info=await tokenInfo(token);
    if(info.missing.length)fail('Google sign-in',`Signed in as ${maskEmail(info.email)} but missing ${info.missing.join(', ')}. Run: npm run preview:login`);
    check('Google sign-in','PASS',`${maskEmail(info.email)||'Signed in'}; Tag Manager read and container-edit scopes present`);
  }catch(e){if(e.checks)throw e;fail('Google sign-in',e instanceof AuthError?e.message:`Sign-in check failed: ${e.message}`);}
  const api=gtmApi(token);

  let probe;
  try{probe=await probeSite(site);}catch(e){fail('Site',`Could not load ${site}: ${e.message.split('\n')[0]}`);}
  const start=probe.finalUrl,siteUrl=new URL(start).origin;
  check('Site',probe.status&&probe.status<400?'PASS':'WARN',`${start} returned ${probe.status}; containers on the page: ${probe.ids.join(', ')||'none'}; ${probe.blockedRequests} outgoing hits blocked during the check`);

  // Web container: the IDs the page actually runs, filtered to what this user can open.
  const candidates=webId?[webId]:probe.ids;
  if(!candidates.length)fail('Web container','No GTM container found on the page. Pass --web=GTM-XXXX if it loads later or behind consent.');
  const accessible=[],denied=[];
  for(const id of candidates){
    try{const c=await api(`accounts/containers:lookup?tagId=${id}`);if(c.usageContext?.includes('web'))accessible.push(c);}
    catch(e){denied.push(`${id} (${e.status===404||e.status===403?'no access':e.message})`);}
  }
  if(!accessible.length)fail('Web container',`The signed-in user cannot open any container on the page: ${denied.join(', ')}.`);
  const webC=accessible[0];
  const ws=pickWorkspace((await api(`${webC.path}/workspaces`)).workspace,webWorkspace);
  if(!ws.workspace)fail('Web container',ws.reason);
  const loader=webId&&!probe.ids.includes(webId)?null:loaderFrom(probe.scripts,webC.publicId);
  const web={lane:'web',id:webC.publicId,name:webC.name,account:webC.accountId,container:webC.containerId,workspace:ws.workspace.workspaceId,workspaceName:ws.workspace.name};
  const webLane=await previewLane(api,web).catch(e=>fail('Web container',`${webC.publicId}: ${e.message}`));
  check('Web container','PASS',`${webC.publicId} "${webC.name}", workspace "${ws.workspace.name}" (${ws.reason}); draft compiles: ${webLane.draft.tag?.length||0} tags, ${webLane.draft.trigger?.length||0} triggers, ${webLane.draft.variable?.length||0} variables; Preview environment ready${loader?.custom?`; custom loader ${new URL(loader.url).hostname}`:''}${accessible.length>1?`; also accessible: ${accessible.slice(1).map(c=>c.publicId).join(', ')}`:''}${denied.length?`; no access: ${denied.join(', ')}`:''}`);

  // Server container: the one whose tagging URL the web draft sends to (or that sits on the site's domain).
  let server=null,serverLane=null;
  if(serverId!=='none'){
    let serverC,url,reason;
    if(serverId){
      serverC=await api(`accounts/containers:lookup?tagId=${serverId}`).catch(e=>fail('Server container',`${serverId}: ${e.status===404||e.status===403?'no access':e.message}`));
      if(!serverC.usageContext?.includes('server'))fail('Server container',`${serverId} is not a server container.`);
      url=serverC.taggingServerUrls?.[0];reason='chosen with a flag';
      if(!url)fail('Server container',`${serverId} has no tagging server URL configured in GTM.`);
    }else{
      const all=(await api(`accounts/${webC.accountId}/containers`)).container||[];
      const pick=pickServerContainer(all,{webDraftUrls:draftUrls(webLane.draft),siteHost:new URL(start).hostname});
      if(pick.match){serverC=pick.match;url=pick.url;reason=pick.reason;}
      else check('Server container',pick.ambiguous?'FAIL':'SKIP',pick.reason+(pick.ambiguous?'':' Web-only Preview will run; pass --server=GTM-XXXX to choose one.'));
      if(pick.ambiguous){const e=new Error(pick.reason);e.checks=checks;throw e;}
    }
    if(serverC){
      const sws=pickWorkspace((await api(`${serverC.path}/workspaces`)).workspace,serverWorkspace);
      if(!sws.workspace)fail('Server container',sws.reason);
      server={lane:'server',id:serverC.publicId,name:serverC.name,account:serverC.accountId,container:serverC.containerId,workspace:sws.workspace.workspaceId,workspaceName:sws.workspace.name,url};
      serverLane=await previewLane(api,server).catch(e=>fail('Server container',`${serverC.publicId}: ${e.message}`));
      check('Server container','PASS',`${serverC.publicId} "${serverC.name}" (${reason}), workspace "${sws.workspace.name}" (${sws.reason}); draft compiles: ${serverLane.draft.client?.length||0} clients, ${serverLane.draft.tag?.length||0} tags; Preview environment ready`);
      const h=await reachable(url);
      check('Tagging server',h.ok?'PASS':'FAIL',h.ok?`${url} answers (HTTP ${h.status} on ${h.path})`:`${url} did not answer; server Preview cannot attach`);
    }
  }else check('Server container','SKIP','Disabled with --server=none.');

  // Preview is debug traffic only where the vendor honours a debug/test marker. GA4 does (_dbg=1);
  // the others below would receive ordinary hits from every Preview run.
  const vendors=unflaggedVendorTags({web:webLane.draft,...(serverLane?{server:serverLane.draft}:{})}).filter(v=>!v.testMode);
  const gate=gateUnflagged(vendors,allowUnflagged);
  const names=list=>[...new Set(list.map(v=>v.vendor))];
  const keys=list=>names(list).map(n=>VENDOR_KEYS[n]).join(',');
  const placeholders=vendors.filter(v=>v.destination==='placeholder');
  const ga4='GA4 hits carry _dbg=1 (DebugView; excluded from reports only if the property has an active Developer traffic filter).';
  if(gate.blocked.length)check('Debug traffic','FAIL',`${ga4} Live runs refused: these would receive Preview hits WITHOUT a debug flag in a real account: ${gate.blocked.map(v=>`${v.vendor} via ${v.lane} "${v.tag}"`).join('; ')}. To accept that, rerun with --allow-unflagged=${keys(gate.blocked)}.`);
  else check('Debug traffic',gate.allowed.length?'WARN':'PASS',`${ga4} ${gate.allowed.length?`Allowed by flag to receive unflagged hits: ${names(gate.allowed).join(', ')}. `:''}${placeholders.length?`${placeholders.length} ${names(placeholders).join(', ')} tags have no debug flag but point at placeholder IDs; their browser hits are blocked during the run.`:''}`.trim());

  const target={site:siteUrl,start,loader:loader?.custom?loader.pattern:null,account:web.account,web,server};
  return {siteEmits:emittedEvents({web:webLane.draft},probe.sources),gate,target,drafts:{web:webLane.draft,...(serverLane?{server:serverLane.draft}:{})},previews:{web:webLane.preview,...(serverLane?{server:serverLane.preview}:{})},checks};
}
