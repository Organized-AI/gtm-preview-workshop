// Preview mode in the dedicated Chrome: sign in with Google, find the container your page
// loads, and open your site with an unpublished workspace's draft instead of the live
// container, the same build Tag Manager's own Preview serves. Then browse (or run a
// journey) and get a findings report.
//
// Given only --site, it prepares a workspace named "Workshop preview" with a canary tag
// (see prepareWorkspace in google.mjs). It changes nothing else in the container, never
// publishes, and stores no Google credential.
import {readOption} from './cli-args.mjs';
import {chromium} from 'playwright-core';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createInterface} from 'node:readline/promises';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {heldToken,holdToken} from './token-helper.mjs';
import {observe} from './observers.mjs';
import {runJourney} from './journeys.mjs';
import {check,markdown} from './checks.mjs';
import {joinTags} from './tag-assistant.mjs';
import {atlasReport,writeShots} from './atlas-report.mjs';
import {redact} from './safety.mjs';
import {ensureChrome,ENDPOINT} from './chrome.mjs';
import {containerDir,loadDispositions,applyDispositions} from './dispositions.mjs';
import {signIn,signInViaService,tagManager,parseGtmUrl,findContainer,prepareWorkspace,containerIdsIn,workspaceUrl} from './google.mjs';

// The hosted sign-in service used when no client is configured. GTM_SIGNIN_URL overrides it.
export const SIGNIN_URL='https://gtm-preview.organizedai.vip';
const CANARY_EVENTS=['gtm_preview_canary','kernel_preview_canary'];
const CANARY_MARK=/__gtmPreviewCanary|__kernelPreviewCanary|gtm_preview_canary|kernel_preview_canary/;
// The canary tag is written into this build, whether or not the page lets it run.
export const buildHasCanary=(body,canary)=>Boolean(canary)&&body.includes(canary)&&CANARY_MARK.test(body);

// The preview address for a gtm.js request of this container, or null for any other request.
// Works for gtm.js served from Google or from a first-party path that keeps `id=`.
export function previewGtmUrl(raw,publicId,tokens){
 let u;try{u=new URL(raw);}catch{return null;}
 if(!u.pathname.endsWith('/gtm.js')||u.searchParams.get('id')!==publicId)return null;
 u.searchParams.set('gtm_auth',tokens.auth);u.searchParams.set('gtm_preview',tokens.preview);u.searchParams.set('gtm_cookies_win','x');
 return u.href;
}

// A script that is this container, however it was fetched: custom loaders (Stape's, or a
// first-party proxy) serve gtm.js from an address that names neither gtm.js nor the id.
export const isContainerScript=(body,publicId)=>body.includes(publicId)&&/google_tag_manager|googletagmanager/.test(body);

// Open `site` in preview mode in `context` and record what it sends.
// With a journey, its safe clicks run; otherwise each page load is a step and
// `waitForUser` (if given) holds the browser open while the person browses.
export async function runPreview({context,site,publicId,tokens,journey,canary,serverOrigin,waitForUser,settleMs=1500,gtmOrigin='https://www.googletagmanager.com'}){
 const tap=await observe(context,{serverOrigin});
 const status={container:publicId,workspaceId:tokens.workspaceId??null,gtmJs:{rewritten:0,status:null,via:null},containerLoaded:false,canary:canary?'not seen':'not configured',pages:0};
 const ours=new WeakSet();let inBuild=false;
 const mark=body=>{if(buildHasCanary(body,canary))inBuild=true;};
 const rewrite=route=>{const url=previewGtmUrl(route.request().url(),publicId,tokens);if(!url)return route.fallback();status.gtmJs.rewritten++;status.gtmJs.via='gtm.js';ours.add(route.request());return route.fallback({url});};
 const onResponse=response=>{if(!ours.has(response.request()))return;status.gtmJs.status=response.status();response.text().then(mark,()=>{});};
 // Custom loaders: fetch each other script, and if it turns out to be this container,
 // answer with the preview build from Google instead. Anything else passes through untouched.
 const draftUrl=previewGtmUrl(`${gtmOrigin}/gtm.js?id=${encodeURIComponent(publicId)}`,publicId,tokens);
 const sniff=async route=>{
  const request=route.request();
  if(request.resourceType()!=='script'||request.method()!=='GET'||ours.has(request)||new URL(request.url()).searchParams.has('gtm_auth'))return route.fallback();
  let response;try{response=await route.fetch();}catch{return route.fallback().catch(()=>{});}
  try{
   const type=response.headers()['content-type']||'';
   if(response.ok()&&/javascript|ecmascript|text\/plain/i.test(type)&&isContainerScript(await response.text(),publicId)){
    const draft=await route.fetch({url:draftUrl});
    status.gtmJs.rewritten++;status.gtmJs.via='custom loader';status.gtmJs.status=draft.status();
    if(draft.ok()){mark(await draft.text());return await route.fulfill({response:draft});}
   }
   return await route.fulfill({response});
  }catch{return route.fallback().catch(()=>{});}
 };
 await context.route('**/*',sniff);await context.route('**/gtm.js*',rewrite);context.on('response',onResponse);
 const page=await context.newPage();
 try{
  const shots={},shoot=async id=>{shots[id]=await page.screenshot().catch(()=>null);};
  if(journey)await runJourney(page,journey,tap,site,{shoot});
  else{
   const next=()=>{status.pages++;const id=`page-${status.pages}`;tap.setStep(id);tap.observations.steps.push({id,type:'navigate',source:'preview',completed:true});};
   next();await page.goto(site,{waitUntil:'load'});
   page.on('framenavigated',frame=>{if(frame===page.mainFrame())next();});
  }
  await page.waitForTimeout(settleMs);
  status.containerLoaded=await page.evaluate(id=>Boolean(window.google_tag_manager?.[id]),publicId).catch(()=>false);
  if(canary)status.canary=await page.waitForFunction(([value,events])=>window.__gtmPreviewCanary===value||window.__kernelPreviewCanary===value||(window.dataLayer||[]).some(e=>e&&events.includes(e.event)&&e.canary===value),[canary,CANARY_EVENTS],{timeout:10000}).then(()=>'seen',()=>'not seen');
  // A site's security policy can stop a Custom HTML tag from running. The draft was still
  // served if the canary tag is written into the build the browser received.
  if(status.canary==='not seen'&&inBuild)status.canary='in the draft, did not run';
  if(!journey)await shoot(`page-${status.pages}`);
  if(waitForUser){await waitForUser(page);if(!shots[`page-${status.pages}`])await shoot(`page-${status.pages}`);}
  await tap.flush();
  if(journey)status.pages=tap.observations.navigation.length;
  return {observations:tap.observations,status,page,shots};
 }finally{
  await context.unroute('**/gtm.js*',rewrite).catch(()=>{});await context.unroute('**/*',sniff).catch(()=>{});context.off('response',onResponse);
 }
}

// The verdict on preview mode itself, before any finding about the container.
export function previewVerdict(status){
 if(!status.gtmJs.rewritten)return {ok:false,text:`The page never loaded ${status.container}. Check that this container is installed on the page you opened.`};
 if(status.gtmJs.status!==200)return {ok:false,text:`Tag Manager refused the preview build (HTTP ${status.gtmJs.status??'no response'}). Click Preview once in Tag Manager for this workspace, then run again.`};
 if(status.canary==='not seen')return {ok:false,text:'The preview build loaded, but the canary tag did not fire. Check that the canary tag is in this workspace with the trigger All Pages, and that its value matches.'};
 if(status.canary==='in the draft, did not run')return {ok:true,text:"Preview mode confirmed: your draft was served and the canary tag is in it. The page stopped the tag from running, which usually means the site's security policy blocks inline scripts. Custom HTML tags will not run on this site until that changes."};
 return {ok:true,text:status.canary==='seen'?'Preview mode confirmed: the canary tag from your unpublished workspace fired.':'The preview build of your workspace loaded. Add the canary tag to prove it is the draft (see the guide).'};
}

export function previewMarkdown(status){
 const verdict=previewVerdict(status);
 return `# GTM preview\n\n${verdict.text}\n\n| | |\n|---|---|\n| Container | ${status.container} |\n| Workspace | ${status.workspaceId} |\n| Preview build served | ${status.gtmJs.rewritten} time(s), HTTP ${status.gtmJs.status??'—'}${status.gtmJs.via?`, through ${status.gtmJs.via}`:''} |\n| Container running on the page | ${status.containerLoaded?'yes':'no'} |\n| Canary | ${status.canary} |\n| Pages seen | ${status.pages} |\n\nNothing was published. The preview tokens and your Google sign-in are not in this report.\n\n`;
}

async function choose(rl,label,items,render){
 if(!items.length)throw Error(`No ${label} found for this Google account.`);
 if(items.length===1){console.log(`${label}: ${render(items[0])}`);return items[0];}
 items.forEach((item,i)=>console.log(`  ${String(i+1).padStart(2)}. ${render(item)}`));
 for(;;){const n=Number((await rl.question(`Choose a ${label} (1-${items.length}): `)).trim());if(Number.isInteger(n)&&n>=1&&n<=items.length)return items[n-1];}
}

// Which account, container and workspace: from a pasted Tag Manager address, or by choosing.
async function pickWorkspace(gtm,rl,gtmUrl){
 const pasted=parseGtmUrl(gtmUrl??(rl?await rl.question('Paste your Tag Manager address (or press Enter to choose from a list): '):''));
 let {accountId,containerId,workspaceId}=pasted??{};
 if(!accountId){
  if(!rl)throw Error('Pass --gtm-url with your Tag Manager address.');
  accountId=(await choose(rl,'account',await gtm.accounts(),a=>a.name)).accountId;
  const web=(await gtm.containers(accountId)).filter(c=>(c.usageContext||['web']).includes('web'));
  containerId=(await choose(rl,'container',web,c=>`${c.name} (${c.publicId})`)).containerId;
 }
 const container=await gtm.container(accountId,containerId);
 if(!(container.usageContext||['web']).includes('web'))throw Error(`${container.publicId} is a ${container.usageContext.join('/')} container. Preview mode here works with web containers.`);
 if(!workspaceId){
  const workspaces=await gtm.workspaces(accountId,containerId);
  if(!rl&&workspaces.length>1)throw Error('This container has several workspaces. Paste the address of the workspace you want.');
  workspaceId=(await choose(rl,'workspace',workspaces,w=>w.name)).workspaceId;
 }
 return {accountId,containerId,workspaceId,publicId:container.publicId,name:container.name};
}

// GTM-… ids in the page's HTML, read with a plain request (no browser, no tags run).
async function pageContainerIds(site){
 try{const res=await fetch(site,{headers:{'user-agent':'Mozilla/5.0 (GTM Preview)'},signal:AbortSignal.timeout(15000)});return containerIdsIn(await res.text());}
 catch{return [];}
}

// One Google sign-in per session: reuse the token the helper holds in memory, else sign in
// and hand the new token to the helper. Runs that cannot start the helper still work.
async function sessionSignIn(service){
 const held=await heldToken({service});
 if(held){console.log(`Using your Google sign-in from earlier in this session (good for ${Math.round(held.expiresIn/60)} more minutes).`);return held;}
 const fresh=await signInViaService({service});
 if(await holdToken({...fresh,service}).catch(()=>false))console.log('Runs in the next hour reuse this sign-in. To forget it now: npm run sign-out');
 return fresh;
}

const FULL=fileURLToPath(new URL('../../scripts/preview.mjs',import.meta.url));

// Plain-words line for each JSON line the full pipeline prints. Returns null to stay quiet.
export function describeStage(o,{canaryTag='ZZ - Preview Canary'}={}){
 if(o.stage==='check'&&o.name==='Web container'&&o.status==='PASS'){
  // The "Workshop preview" workspace starts from the published version. Little in it usually means
  // the person's work sits unpublished in another workspace.
  const tags=Number(/draft compiles: (\d+) tags/.exec(o.detail)?.[1]);
  if(tags<=1)return `OK   ${o.name}: ${o.detail}\nNOTE This workspace holds ${tags?'only the canary tag':'no tags'}: it starts from your published version. If your tags are in another workspace that is not published yet, run again with --gtm-url and that workspace's address from the browser's address bar.`;
 }
 if(o.stage==='check')return `${o.status==='PASS'?'OK  ':o.status==='SKIP'?'SKIP':o.status==='WARN'?'NOTE':'FAIL'} ${o.name}: ${o.detail}`;
 if(o.stage==='connected')return `Preview mode is open: web container ${o.web}${o.server?`, server container ${o.server}${o.serverSawPageView?' (it received the page view)':''}`:''}.`;
 if(o.stage==='plan')return `Visiting the page, scrolling, then following ${o.links.length} links.`;
 if(o.stage==='step'){
  const canary=o.n===1&&o.webTagsFired?.includes(canaryTag)?'\nPreview mode confirmed: the canary tag from your unpublished workspace fired.':'';
  return `Step ${o.n}: ${o.action}: ${o.webTagsFired?.length||0} web tags fired${o.serverTags?.length?`, ${o.serverTags.length} server tags`:''}.${canary}`;
 }
 if(o.stage==='verify'&&o.status==='started')return 'Checking every tag, trigger and variable with test events (they go to a placeholder Google Analytics ID, never your property)…';
 if(o.stage==='verify'&&o.status&&o.status!=='started')return `Component check ${o.status}${o.note?`: ${o.note}`:''}.`;
 if(o.stage==='error')return `Stopped: ${o.error}`;
 return null;
}

// Runs scripts/preview.mjs with the sign-in already made here. The token goes through the
// child's environment only; every line printed is checked for secrets first.
async function fullPreview({site,target,accessToken,canary,out,allow,server,steps,secrets}){
 console.log(`Opening ${site} with workspace ${target.workspaceId} of ${target.publicId} in preview mode. Tags fire for real; forms are never submitted.`);
 const args=[FULL,site,`--web=${target.publicId}`,`--web-workspace=${target.workspaceId}`,...(out?[`--out=${out}`]:[]),...(allow?[`--allow-unflagged=${allow}`]:[]),...(server?[`--server=${server}`]:[]),...(steps?[`--steps=${steps}`]:[])];
 const child=spawn(process.execPath,args,{stdio:['ignore','pipe','pipe'],env:{...process.env,GTM_PREVIEW_ACCESS_TOKEN:accessToken}});
 let done=null,err='';
 child.stderr.on('data',d=>err+=d);
 for await(const line of createLineReader(child.stdout)){
  let o;try{o=JSON.parse(line);}catch{if(line.trim())console.log(redact(line,secrets));continue;}
  if(o.stage==='done')done=o;
  const text=describeStage(o);if(text)console.log(redact(text,secrets));
 }
 const code=await new Promise(r=>child.on('close',r));
 if(err.trim())console.error(redact(err.trim(),secrets).split('\n').slice(-6).join('\n'));
 if(done?.finalReport)console.log(`\nRun ${done.status}. Report: ${done.finalReport} (text version: ${done.markdown})`);
 else if(!done)console.error('\nThe run did not finish. The messages above say why; checks that failed are marked FAIL.');
 return code??2;
}
const HANDED=Symbol('handed to the full pipeline');
const createLineReader=stream=>createInterface({input:stream,crlfDelay:Infinity});

// CLI: npm run preview -- --site <url> [--container GTM-…] [--gtm-url <address>] [--journey <file>] [--canary <value>] [--no-browse] [--out <dir>]
// With --site and no --gtm-url, the workspace and canary tag are prepared for you.
if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 const args=process.argv.slice(2);const option=name=>readOption(args,name);
 const rl=process.stdin.isTTY?createInterface({input:process.stdin,output:process.stdout}):null;
 const secrets=[];let browser,page;
 try{
  let workspaceTags=[];
  let target,tokens,canary=option('--canary')??process.env.CANARY??undefined;const env=process.env;
  let site=option('--site');
  if(env.GTM_AUTH&&env.GTM_PREVIEW&&env.GTM_PUBLIC_ID){
   // Preview tokens you already have (for example from a Tag Manager MCP): no Google sign-in.
   target={publicId:env.GTM_PUBLIC_ID,name:env.GTM_PUBLIC_ID};tokens={auth:env.GTM_AUTH,preview:env.GTM_PREVIEW,workspaceId:env.GTM_WORKSPACE_ID??null};
   console.log(`Using the preview tokens in the environment for ${target.publicId}.`);
  }else{
   // Your own Google client if you set one; otherwise the hosted sign-in service.
   const service=env.GTM_SIGNIN_URL||SIGNIN_URL;
   const {accessToken}=env.GTM_OAUTH_CLIENT_ID||!service?await signIn({clientId:env.GTM_OAUTH_CLIENT_ID,clientSecret:env.GTM_OAUTH_CLIENT_SECRET}):await sessionSignIn(service);
   secrets.push(accessToken);console.log('Signed in to Google.');
   const gtm=tagManager(accessToken);
   if(site&&!option('--gtm-url')){
    if(!/^https?:\/\//.test(site))throw Error('A page address starting with https:// is needed (--site).');
    // Automatic setup: the container the page loads, then the "Workshop preview" workspace with its canary tag.
    const found=await findContainer(gtm,{pageIds:await pageContainerIds(site),publicId:option('--container')});
    console.log(`Container: ${found.name} (${found.publicId}).`);
    canary??='canary-1';
    const {workspaceId}=await prepareWorkspace(gtm,{...found,canary});
    target={...found,workspaceId};
    console.log(`Workspace: ${workspaceUrl(target)}`);
   }else target=await pickWorkspace(gtm,rl,option('--gtm-url'));
   // The full report (every component, the server container, step screenshots) unless a journey
   // file or --quick asks for the single-page run below.
   if(site&&!option('--journey')&&!args.includes('--quick')&&existsSync(FULL)){
    process.exitCode=await fullPreview({site,target,accessToken,canary,out:option('--out'),allow:option('--allow-unflagged'),server:option('--server'),steps:option('--steps'),secrets});
    throw HANDED;
   }
   console.log(`Building the preview of ${target.name} (${target.publicId}), workspace ${target.workspaceId}…`);
   tokens=await gtm.previewTokens(target);
   workspaceTags=await gtm.tags(target.accountId,target.containerId,target.workspaceId).then(list=>list.map(t=>({name:t.name,type:t.type,paused:!!t.paused})),()=>[]);
   if(tokens.syncError)console.log('Note: Tag Manager reports the workspace is out of sync with the live version.');
  }
  secrets.push(tokens.auth);
  site??=rl?(await rl.question(`Which page should open? (a page where ${target.publicId} is installed): `)).trim():undefined;
  if(!site||!/^https?:\/\//.test(site))throw Error('A page address starting with https:// is needed (--site).');
  const journeyFile=option('--journey');const journey=journeyFile?JSON.parse(await readFile(journeyFile)):undefined;
  const browse=!args.includes('--no-browse')&&!journey&&rl;
  await ensureChrome();
  browser=await chromium.connectOverCDP(ENDPOINT);
  const run=await runPreview({context:browser.contexts()[0],site,publicId:target.publicId,tokens,journey,canary,serverOrigin:process.env.SGTM_ORIGIN,
   waitForUser:browse?async()=>{console.log('\nPreview mode is open in the Chrome window. Browse your site there.');await rl.question('Press Enter here when you are done… ');}:undefined});
  page=run.page;
  const evidence=redact(run.observations,secrets);
  let result=applyDispositions(check(evidence),await loadDispositions(await containerDir(target.publicId)));
  result.preview=run.status;result.tags=joinTags(evidence);
  const out=option('--out')??`reports/preview-${new Date().toISOString().slice(0,19).replace(/[:T]/g,'-')}`;
  const files=[['observations.json',JSON.stringify(evidence,null,2)],['result.json',JSON.stringify(result,null,2)],['report.md',previewMarkdown(run.status)+markdown(result).replace(/^# Local GTM audit\n\n/,'## Findings\n\n')],];
  const md=files.find(([n])=>n==='report.md')[1];
  await mkdir(out,{recursive:true});const shotFiles=await writeShots(out,run.shots);
  files.push(['report.html',await atlasReport({result,evidence,status:run.status,verdict:previewVerdict(run.status),site,shots:shotFiles,markdown:md,workspaceTags,canarySeen:run.status.canary==='seen'})]);
  // Last line of defence: nothing secret is written, whatever the code above did.
  if(files.some(([,text])=>secrets.some(s=>text.includes(s))))throw Error('A credential reached the report; nothing was written.');
  await mkdir(out,{recursive:true});for(const [name,text]of files)await writeFile(`${out}/${name}`,text);
  const verdict=previewVerdict(run.status);
  console.log(`\n${verdict.text}\n${result.status}: ${result.findings.length} findings${result.summary.disposed?` (${result.summary.disposed} marked, ${result.summary.open} open)`:''}. Report: ${out}/report.html (text version: report.md)`);
  process.exitCode=!verdict.ok?2:result.status==='FAIL'?1:0;
 }catch(error){
  if(error!==HANDED)console.error(`\n${redact(String(error.message),secrets).slice(0,600)}`);process.exitCode=2;
 }finally{
  rl?.close();if(page)await page.close().catch(()=>{});if(browser)await browser.close().catch(()=>{});
 }
}
