// Shared live Preview session: API quick preview, web Preview first, server Preview second.
// A target is either TARGET below or one resolved by scripts/live/discover.mjs:
// {site, start?, loader?, web:{lane,id,account,container,workspace}, server:{lane,id,account,container,workspace,url}|null}
// Preview credentials stay in memory. Nothing here publishes or edits a workspace.
import {createHash} from 'node:crypto';
import {accessToken,gtmApi} from './google-auth.mjs';
import {chromium} from 'playwright-core';
import {assertDedicatedChrome} from '../../runtime/local/safety.mjs';

export const TARGET={
  site:'https://organizedai.vip',
  account:'6361075798',
  loader:'https://yseeokxm.usd.stape.io/zayseeokxm.js*',
  web:{lane:'web',id:'GTM-T3SL8JPK',container:'255600019',workspace:'2'},
  server:{lane:'server',id:'GTM-T2Z8HR8C',container:'289151610',workspace:'3',url:'https://organizedai.vip/collection'},
};

// Identity of a draft's content. The version-level fingerprint is a compile timestamp that changes on
// every quick_preview call, so it is excluded; each entity carries its own fingerprint.
const DRAFT_PARTS=['tag','trigger','variable','client','builtInVariable','customTemplate','gtagConfig','transformation','zone','folder'];
export const draftHash=version=>createHash('sha256').update(JSON.stringify(DRAFT_PARTS.map(k=>version[k]||[]))).digest('hex');

// Compile one workspace for Preview and fetch its preview environment. Returns the draft and the
// in-memory preview credentials; neither the credentials nor the token are written anywhere.
export async function previewLane(api,c,account){
  const path=`accounts/${c.account||account}/containers/${c.container}`;
  const q=await api(`${path}/workspaces/${c.workspace}:quick_preview`,{method:'POST'});
  if(q.compilerError)throw Error(c.lane+' workspace has compiler errors');
  if(q.syncStatus?.mergeConflict||q.syncStatus?.syncError)throw Error(c.lane+' workspace sync error');
  const env=await api(path+'/environments');
  const e=env.environment?.find(e=>e.type==='workspace'&&e.workspaceId===c.workspace);
  if(!e?.authorizationCode)throw Error(`${c.lane} workspace has no preview environment yet; click Preview once for it in the GTM UI, then rerun`);
  return {draft:{...q.containerVersion,draftHash:draftHash(q.containerVersion)},preview:{auth:e.authorizationCode,preview:'env-'+e.environmentId}};
}

export async function fetchDrafts(target=TARGET,api=gtmApi(accessToken())){
  const drafts={},previews={};
  for(const c of [target.web,target.server].filter(Boolean)){
    const r=await previewLane(api,c,target.account);
    drafts[c.lane]=r.draft;previews[c.lane]=r.preview;
  }
  return {drafts,previews};
}

// Returns {web, server, site, context, close, serverSawPageView}. Only pages opened here are closed;
// Chrome keeps running. server is null for a web-only target.
export async function openPreviewSession({previews,out,target=TARGET,beforeReload}){
  assertDedicatedChrome();
  const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
  const context=browser.contexts()[0];
  const owned=[];
  // The container script must request the workspace draft. Tag Assistant's cookies only reach
  // googletagmanager.com, so the Preview tokens are added to the loader URL itself (custom loaders too).
  const withTokens=route=>{
    const u=new URL(route.request().url());
    u.searchParams.set('gtm_auth',previews.web.auth);u.searchParams.set('gtm_preview',previews.web.preview);u.searchParams.set('gtm_cookies_win','x');
    return route.continue({url:u.href});
  };
  const gtmJs=route=>new URL(route.request().url()).searchParams.get('id')===target.web.id?withTokens(route):route.fallback();
  const unroutes=[()=>context.unroute('**/gtm.js*',gtmJs)];
  if(target.loader)unroutes.push(()=>context.unroute(target.loader,withTokens));
  const close=async()=>{for(const u of unroutes)await u().catch(()=>{});for(const p of owned)await p.close().catch(()=>{});await browser.close();};
  try{
    await context.route('**/gtm.js*',gtmJs);
    if(target.loader)await context.route(target.loader,withTokens);
    const web=await context.newPage();owned.push(web);
    const u=new URL('https://tagassistant.google.com/');
    u.hash='/?'+new URLSearchParams({source:'TAG_MANAGER',id:target.web.id,gtm_auth:previews.web.auth,gtm_preview:previews.web.preview,url:target.start||target.site+'/'});
    await web.goto(u.href,{waitUntil:'domcontentloaded'});
    const popup=web.waitForEvent('popup',{timeout:45000}).catch(()=>null);
    await web.locator('button').filter({hasText:/^\s*Connect\s*$/}).click({timeout:25000});
    const site=await popup;
    if(!site)throw Error('Preview site popup missing');
    owned.push(site);
    await web.getByText('Connected',{exact:true}).filter({visible:true}).first().waitFor({timeout:45000});
    if(out)await web.screenshot({path:out+'/web-connected.png'});
    const proceed=web.locator('button').filter({hasText:/^\s*Continue\s*$/});
    if(await proceed.count())await proceed.first().click();
    let server=null;
    if(target.server){
      // Opening the tagging server's debug page sets its Preview cookies; hits from the site then show there.
      server=await context.newPage();owned.push(server);
      const s=new URL(target.server.url.replace(/\/+$/,'')+'/gtm/debug');
      s.search=new URLSearchParams({id:target.server.id,gtm_auth:previews.server.auth,gtm_preview:previews.server.preview,canonicalId:target.server.container,hl:'en'});
      await server.goto(s.href,{waitUntil:'domcontentloaded'});
      await server.getByText(target.server.id,{exact:false}).first().waitFor({timeout:25000});
      if(out)await server.screenshot({path:out+'/server-connected.png'});
    }
    if(beforeReload)await beforeReload({site,server,context,unroutes});
    await site.reload({waitUntil:'domcontentloaded'});
    // A site whose web container does not route to the server simply shows nothing there; not an error here.
    const serverSawPageView=server?await server.getByText('page_view',{exact:true}).filter({visible:true}).first().waitFor({timeout:30000}).then(()=>true,()=>false):false;
    return {web,server,site,context,close,serverSawPageView};
  }catch(e){await close();throw e;}
}

export const scrub=message=>String(message).split('\n')[0].replace(/https?:\/\/\S+/g,'[URL omitted]');
