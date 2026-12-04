// Google sign-in for the local preview command, and the few Tag Manager API calls it needs.
//
// Sign-in is the installed-app flow: a one-off server on 127.0.0.1 receives Google's
// redirect, with PKCE and a single-use state. It runs in the person's everyday browser,
// where they are already signed in to Google, never in the automated Chrome.
//
// Nothing is stored. The access token lives in this process only and expires within an
// hour; no refresh token is requested.
import {createServer} from 'node:http';
import {createHash,randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';

export const SCOPES=[
 'https://www.googleapis.com/auth/tagmanager.readonly',                // accounts, containers, workspaces, environments
 'https://www.googleapis.com/auth/tagmanager.edit.containerversions',  // workspaces.quick_preview
 'https://www.googleapis.com/auth/tagmanager.edit.containers',         // make the "Workshop preview" workspace and its canary tag
];
const AUTH_URL='https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL='https://oauth2.googleapis.com/token';
const API='https://tagmanager.googleapis.com/tagmanager/v2';
const b64url=bytes=>Buffer.from(bytes).toString('base64url');

// Open a URL in the person's default browser. Failure is fine: the URL is also printed.
export function openInBrowser(url){
 const [command,args]=process.platform==='darwin'?['open',[url]]
  :process.platform==='win32'?['rundll32',['url.dll,FileProtocolHandler',url]]
  :['xdg-open',[url]];
 try{spawn(command,args,{stdio:'ignore',detached:true}).on('error',()=>{}).unref();}catch{}
}

const page=(title,text)=>`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;margin:3rem;max-width:36rem"><h1 style="font-size:1.4rem">${title}</h1><p>${text}</p>`;

// Wait for Google's redirect carrying `state`. Requests with any other state are
// answered and ignored, so a stray or forged request cannot finish the sign-in.
function listen(state,timeoutMs,param='code'){
 return new Promise((resolveListen,rejectListen)=>{
  let settle;const result=new Promise((resolve,reject)=>{settle={resolve,reject};});
  result.catch(()=>{});
  const server=createServer((req,res)=>{
   const params=new URL(req.url,'http://127.0.0.1').searchParams;
   const reply=(status,title,text)=>{res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(page(title,text));};
   if(params.get('state')!==state)return reply(400,'Sign-in link not recognised','Go back to the terminal and run the command again.');
   if(params.get('error')){reply(200,'Sign-in cancelled','You can close this tab and go back to the terminal.');return settle.reject(Error(params.get('error')==='access_denied'?'Google sign-in was cancelled.':`Google sign-in failed (${params.get('error').slice(0,60)}).`));}
   const code=params.get(param);
   if(!code)return reply(400,'Sign-in incomplete','Go back to the terminal and run the command again.');
   reply(200,'Signed in','You can close this tab and go back to the terminal.');settle.resolve(code);
  });
  const timer=setTimeout(()=>settle.reject(Error('Timed out waiting for Google sign-in.')),timeoutMs);
  result.finally(()=>clearTimeout(timer)).catch(()=>{});
  server.on('error',rejectListen);
  server.listen(0,'127.0.0.1',()=>resolveListen({server,port:server.address().port,result}));
 });
}

// Sign in and return a Tag Manager access token. `open` and `fetch` are injectable for tests.
export async function signIn({clientId,clientSecret,open=openInBrowser,fetch=globalThis.fetch,print=console.log,timeoutMs=300000}){
 if(!clientId||!clientSecret)throw Error('No Google sign-in is configured. Set GTM_SIGNIN_URL, or GTM_OAUTH_CLIENT_ID and GTM_OAUTH_CLIENT_SECRET. See "Set up Google sign-in" in the guide.');
 const state=b64url(randomBytes(32)),verifier=b64url(randomBytes(48));
 const challenge=b64url(createHash('sha256').update(verifier).digest());
 const {server,port,result}=await listen(state,timeoutMs);
 const redirectUri=`http://127.0.0.1:${port}`;
 try{
  const url=new URL(AUTH_URL);
  url.search=new URLSearchParams({client_id:clientId,redirect_uri:redirectUri,response_type:'code',scope:SCOPES.join(' '),state,code_challenge:challenge,code_challenge_method:'S256',prompt:'select_account'}).toString();
  print('Opening Google sign-in in your browser. If nothing opens, copy this address into your browser:');
  print(url.href);
  open(url.href);
  const code=await result;
  const res=await fetch(TOKEN_URL,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,code,code_verifier:verifier,grant_type:'authorization_code',redirect_uri:redirectUri})});
  let body={};try{body=await res.json();}catch{}
  if(!res.ok||!body.access_token){
   if(body.error==='invalid_client')throw Error('Google rejected the sign-in client. Check GTM_OAUTH_CLIENT_ID and GTM_OAUTH_CLIENT_SECRET, and that the client type is "Desktop app".');
   throw Error(`Google did not complete the sign-in (${String(body.error||res.status).slice(0,60)}).`);
  }
  const granted=String(body.scope||'').split(/\s+/);
  if(!SCOPES.every(scope=>granted.includes(scope)))throw Error('All the Tag Manager permissions are needed. Run again and leave them all ticked on the consent screen.');
  return {accessToken:body.access_token,expiresIn:body.expires_in??3600};
 }finally{server.close();server.closeAllConnections?.();}
}

// Sign in through a hosted sign-in service (the worker's /oauth routes). The service
// holds the Google client secret; this tool holds none. It opens the service's sign-in
// page with a challenge, receives a one-minute code on 127.0.0.1, and exchanges the code
// plus the challenge's answer for a one-hour Google access token.
export async function signInViaService({service,open=openInBrowser,fetch=globalThis.fetch,print=console.log,timeoutMs=300000}){
 let base;try{base=new URL(service);}catch{throw Error('GTM_SIGNIN_URL is not a valid address.');}
 if(base.protocol!=='https:'&&!['127.0.0.1','localhost'].includes(base.hostname))throw Error('GTM_SIGNIN_URL must start with https://');
 const state=b64url(randomBytes(24)),verifier=b64url(randomBytes(48));
 const {server,port,result}=await listen(state,timeoutMs,'handoff');
 try{
  const url=new URL('/oauth/google/start',base);
  url.search=new URLSearchParams({cli_port:String(port),cli_challenge:b64url(createHash('sha256').update(verifier).digest()),cli_state:state}).toString();
  print('Opening Google sign-in in your browser. If nothing opens, copy this address into your browser:');
  print(url.href);
  open(url.href);
  const handoff=await result;
  const res=await fetch(new URL('/oauth/cli/token',base).href,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({handoff,verifier})});
  let body={};try{body=await res.json();}catch{}
  if(!res.ok||!body.access_token)throw Error(`Sign-in could not be completed: ${String(body.error||`the sign-in service answered ${res.status}`).slice(0,200)}`);
  return {accessToken:body.access_token,expiresIn:body.expires_in??3600};
 }finally{server.close();server.closeAllConnections?.();}
}

// Account, container and workspace ids from a Tag Manager address bar URL.
export function parseGtmUrl(text){
 const m=String(text??'').match(/accounts\/(\d+)\/containers\/(\d+)(?:\/workspaces\/(\d+))?/);
 return m?{accountId:m[1],containerId:m[2],workspaceId:m[3]??null}:null;
}

export class GtmApiError extends Error{constructor(status,message){super(message);this.status=status;}}

function explain(status,body){
 const reason=body?.error?.errors?.[0]?.reason||body?.error?.status||'';
 const google=String(body?.error?.message||'').slice(0,200);
 if(status===401)return 'Google sign-in expired. Run the command again.';
 if(reason==='accessNotConfigured'||/has not been used in project|is disabled/i.test(google))return 'The Tag Manager API is not enabled in the Google Cloud project that owns the sign-in client. Enable it, wait a minute, and run again.';
 if(status===403)return `Your Google account cannot do this on that container. Preview needs at least Edit access in Tag Manager.${google?` Google said: ${google}`:''}`;
 if(status===404)return 'Tag Manager could not find that account, container or workspace. Check the ids or the address you pasted.';
 if(status===429)return "Tag Manager's request limit was reached. Wait a minute and run again.";
 return `Tag Manager answered ${status}.${google?` ${google}`:''}`;
}

// The Tag Manager calls the preview command makes, as the signed-in person.
export function tagManager(accessToken,{fetch=globalThis.fetch,retryWaits=[10000,30000]}={}){
 const id=value=>{if(!/^\d+$/.test(String(value)))throw Error(`Not a Tag Manager id: ${String(value).slice(0,40)}`);return value;};
 async function call(path,init={},attempt=0){
  const res=await fetch(API+path,{...init,headers:{authorization:`Bearer ${accessToken}`,...init.headers}});
  if(res.status===429&&attempt<retryWaits.length){await new Promise(r=>setTimeout(r,retryWaits[attempt]));return call(path,init,attempt+1);}
  let body={};try{body=await res.json();}catch{}
  if(!res.ok)throw new GtmApiError(res.status,explain(res.status,body));
  return body;
 }
 async function all(path,key){
  const out=[];let pageToken;
  do{const body=await call(path+(pageToken?`?pageToken=${encodeURIComponent(pageToken)}`:''));out.push(...(body[key]||[]));pageToken=body.nextPageToken;}while(pageToken&&out.length<2000);
  return out;
 }
 const container=(a,c)=>`/accounts/${id(a)}/containers/${id(c)}`;
 return {
  accounts:()=>all('/accounts','account'),
  containers:async accountId=>all(`/accounts/${id(accountId)}/containers`,'container'),
  container:async(accountId,containerId)=>call(container(accountId,containerId)),
  // One call from a GTM-… id to the container, without listing every account.
  lookup:async publicId=>call(`/accounts/containers:lookup?tagId=${encodeURIComponent(publicId)}`),
  workspaces:async(accountId,containerId)=>all(`${container(accountId,containerId)}/workspaces`,'workspace'),
  createWorkspace:async(accountId,containerId,body)=>call(`${container(accountId,containerId)}/workspaces`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
  tags:async(accountId,containerId,workspaceId)=>all(`${container(accountId,containerId)}/workspaces/${id(workspaceId)}/tags`,'tag'),
  createTag:async(accountId,containerId,workspaceId,body)=>call(`${container(accountId,containerId)}/workspaces/${id(workspaceId)}/tags`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
  updateTag:async(accountId,containerId,workspaceId,tagId,body)=>call(`${container(accountId,containerId)}/workspaces/${id(workspaceId)}/tags/${id(tagId)}`,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),
  // Build the workspace's preview, then read the environment that serves it. The
  // authorization code is a credential: callers keep it in memory only.
  async previewTokens({accountId,containerId,workspaceId}){
   const base=container(accountId,containerId);
   const quick=await call(`${base}/workspaces/${id(workspaceId)}:quick_preview`,{method:'POST'});
   if(quick.compilerError)throw new GtmApiError(400,'The workspace does not compile. Open it in Tag Manager, fix the error it shows, and run again.');
   if(quick.syncStatus?.mergeConflict)throw new GtmApiError(409,'The workspace has a merge conflict with the live version. Resolve it in Tag Manager and run again.');
   const environments=(await call(`${base}/environments`)).environment||[];
   const forWorkspaces=environments.filter(env=>String(env.type||'').toLowerCase()==='workspace');
   const env=forWorkspaces.find(e=>String(e.workspaceId)===String(workspaceId));
   if(!env)throw new GtmApiError(404,'This workspace has no preview environment yet. In Tag Manager, open the workspace, click Preview once, close the Tag Assistant tab that opens, and run again.');
   if(!env.authorizationCode||!env.environmentId)throw new GtmApiError(502,'Tag Manager returned a preview environment without its tokens.');
   return {auth:String(env.authorizationCode),preview:`env-${env.environmentId}`,workspaceId:String(workspaceId),syncError:Boolean(quick.syncStatus?.syncError)};
  },
 };
}

// ---- Automatic setup: the container from the page, and a workspace with a canary tag ----

export const WORKSPACE_NAME='Workshop preview';
export const CANARY_TAG='ZZ - Preview Canary';
const ALL_PAGES='2147479553';   // Tag Manager's built-in All Pages trigger
export const safeCanary=value=>{if(!/^[\w-]{1,40}$/.test(String(value)))throw Error('The canary value may use only letters, numbers, - and _.');return String(value);};
export const canaryHtml=value=>`<script>\n  window.__gtmPreviewCanary = '${safeCanary(value)}';\n  window.dataLayer = window.dataLayer || [];\n  window.dataLayer.push({ event: 'gtm_preview_canary', canary: '${safeCanary(value)}' });\n</script>`;
export const workspaceUrl=({accountId,containerId,workspaceId})=>`https://tagmanager.google.com/#/container/accounts/${accountId}/containers/${containerId}/workspaces/${workspaceId}`;

// GTM-… ids written in a page's HTML. Pages that load Tag Manager through a custom
// loader may not show one; the caller then falls back to the person's containers.
export const containerIdsIn=html=>[...new Set(String(html).match(/\bGTM-[A-Z0-9]{4,12}\b/g)||[])];

// The web container to preview: the one the page loads that this Google account can see,
// or `publicId` when the person names it.
export async function findContainer(gtm,{pageIds=[],publicId}={}){
 const web=c=>(c.usageContext||['web']).includes('web');
 const shape=c=>({accountId:String(c.accountId),containerId:String(c.containerId),publicId:c.publicId,name:c.name});
 const look=async id=>{try{const c=await gtm.lookup(id);return c&&web(c)?shape(c):null;}catch(error){if([403,404].includes(error.status))return null;throw error;}};
 if(publicId){
  const hit=await look(publicId);
  if(!hit)throw Error(`Your Google account cannot see ${publicId}. Sign in with the account you use for Tag Manager, or ask the container's admin for Edit access.`);
  return hit;
 }
 if(pageIds.length){
  const loaded=(await Promise.all(pageIds.map(look))).filter(Boolean);
  if(loaded.length===1)return loaded[0];
  if(loaded.length>1)throw Error(`The page loads several of your containers: ${loaded.map(c=>`${c.publicId} (${c.name})`).join(', ')}. Run again with --container and the one you want.`);
  throw Error(`The page loads ${pageIds.join(', ')}, which your Google account cannot see. Sign in with the account you use for Tag Manager, or ask the container's admin for Edit access.`);
 }
 // The page hides its container (a custom loader): fall back to the person's own list.
 const mine=[];
 for(const account of await gtm.accounts())
  for(const c of await gtm.containers(account.accountId))
   if((c.usageContext||['web']).includes('web'))mine.push({accountId:String(c.accountId??account.accountId),containerId:String(c.containerId),publicId:c.publicId,name:c.name});
 const list=items=>items.slice(0,10).map(c=>`${c.publicId} (${c.name})`).join(', ');
 if(mine.length===1)return mine[0];
 if(!mine.length)throw Error('This Google account has no web containers in Tag Manager. Sign in with the account you use for Tag Manager.');
 throw Error(`The page does not show which container it loads. Run again with --container and one of yours: ${list(mine)}.`);
}

// Find or make the "Workshop preview" workspace, and make sure it holds the canary tag.
// It touches nothing else in the container, and never submits or publishes.
export async function prepareWorkspace(gtm,{accountId,containerId,canary,print=console.log}){
 const value=safeCanary(canary);
 let workspace=(await gtm.workspaces(accountId,containerId)).find(w=>w.name===WORKSPACE_NAME);
 if(workspace)print(`Using the workspace "${WORKSPACE_NAME}".`);
 else{
  try{workspace=await gtm.createWorkspace(accountId,containerId,{name:WORKSPACE_NAME,description:'Made by GTM Preview for preview runs. Nothing in it is published. Safe to delete.'});}
  catch(error){
   if(error.status===400||error.status===409)throw Error(`Tag Manager would not add a workspace (a free container has room for three). Delete one you no longer need, or run again with --gtm-url and the address of one of yours. Tag Manager said: ${error.message}`);
   throw error;
  }
  print(`Made the workspace "${WORKSPACE_NAME}".`);
 }
 const workspaceId=String(workspace.workspaceId);
 const body={name:CANARY_TAG,type:'html',notes:'Proves a preview run loaded this unpublished workspace. Made by GTM Preview.',
  parameter:[{type:'template',key:'html',value:canaryHtml(value)},{type:'boolean',key:'supportDocumentWrite',value:'false'}],firingTriggerId:[ALL_PAGES]};
 const existing=(await gtm.tags(accountId,containerId,workspaceId)).find(t=>t.name===CANARY_TAG);
 if(!existing){await gtm.createTag(accountId,containerId,workspaceId,body);print(`Added the tag "${CANARY_TAG}" to it.`);}
 else if(!JSON.stringify(existing.parameter||[]).includes(value)){await gtm.updateTag(accountId,containerId,workspaceId,existing.tagId,body);print(`Updated the tag "${CANARY_TAG}" in it.`);}
 return {workspaceId};
}
