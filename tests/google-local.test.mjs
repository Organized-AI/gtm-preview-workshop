import {test} from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {signIn,tagManager,parseGtmUrl,SCOPES} from '../runtime/local/google.mjs';
import {previewGtmUrl,previewVerdict} from '../runtime/local/preview.mjs';
import {redact} from '../runtime/local/safety.mjs';

const CLIENT={clientId:'desktop-client.apps.googleusercontent.com',clientSecret:'desktop-secret-value'};
// A stand-in for Google's token endpoint that checks what real Google checks.
function tokenEndpoint({scope=SCOPES.join(' '),challenge}={}){
 const seen={};
 const fetch=async(url,init)=>{
  assert.equal(url,'https://oauth2.googleapis.com/token');const p=new URLSearchParams(init.body);Object.assign(seen,Object.fromEntries(p));
  if(p.get('client_secret')!==CLIENT.clientSecret)return Response.json({error:'invalid_client'},{status:401});
  if(p.get('code')!=='good-code'||createHash('sha256').update(p.get('code_verifier')).digest('base64url')!==challenge.value)return Response.json({error:'invalid_grant'},{status:400});
  return Response.json({access_token:'ya29.test-access-token',expires_in:3599,scope,token_type:'Bearer'});
 };
 return {fetch,seen};
}
// A stand-in for the person's browser: reads the consent URL and follows Google's redirect.
const browser=(challenge,{query=s=>`code=good-code&state=${s}`,before}={})=>async url=>{
 const u=new URL(url);challenge.value=u.searchParams.get('code_challenge');challenge.url=u;
 if(before)await before(u);
 await fetch(`${u.searchParams.get('redirect_uri')}/?${query(u.searchParams.get('state'))}`);
};

test('sign-in: loopback redirect, PKCE, exact scopes, no refresh token, nothing stored',async()=>{
 const challenge={};const {fetch,seen}=tokenEndpoint({challenge});
 const printed=[];const result=await signIn({...CLIENT,fetch,open:browser(challenge),print:line=>printed.push(line)});
 assert.deepEqual(result,{accessToken:'ya29.test-access-token',expiresIn:3599});
 const q=challenge.url.searchParams;
 assert.equal(challenge.url.origin+challenge.url.pathname,'https://accounts.google.com/o/oauth2/v2/auth');
 assert.match(q.get('redirect_uri'),/^http:\/\/127\.0\.0\.1:\d+$/);
 assert.deepEqual([q.get('scope'),q.get('response_type'),q.get('code_challenge_method'),q.get('prompt'),q.get('access_type')],[SCOPES.join(' '),'code','S256','select_account',null]);
 assert.equal(seen.redirect_uri,q.get('redirect_uri'));assert.equal(seen.grant_type,'authorization_code');
 // The consent address printed for copying carries no secret.
 assert.doesNotMatch(printed.join('\n'),/desktop-secret-value|ya29/);
});

test('sign-in: forged state is ignored, cancel and missing permissions are explained, wrong secret is named',async()=>{
 const challenge={};const {fetch}=tokenEndpoint({challenge});
 // A request with someone else's state does not finish the sign-in; the real one still can.
 const forged=browser(challenge,{before:async u=>{const r=await globalThis.fetch(`${u.searchParams.get('redirect_uri')}/?code=evil&state=forged`);assert.equal(r.status,400);}});
 assert.equal((await signIn({...CLIENT,fetch,open:forged,print:()=>{}})).accessToken,'ya29.test-access-token');
 await assert.rejects(signIn({...CLIENT,fetch,open:browser(challenge,{query:s=>`error=access_denied&state=${s}`}),print:()=>{}}),/cancelled/);
 const partial=tokenEndpoint({challenge,scope:SCOPES[0]});
 await assert.rejects(signIn({...CLIENT,fetch:partial.fetch,open:browser(challenge),print:()=>{}}),/All the Tag Manager permissions/);
 await assert.rejects(signIn({...CLIENT,clientSecret:'wrong',fetch,open:browser(challenge),print:()=>{}}),/Desktop app/);
 await assert.rejects(signIn({clientId:'',clientSecret:'',print:()=>{}}),/GTM_OAUTH_CLIENT_ID/);
 await assert.rejects(signIn({...CLIENT,fetch,open:()=>{},print:()=>{},timeoutMs:200}),/Timed out/);
});

// A stand-in for the Tag Manager API.
function tagManagerApi({compilerError=false,environments,status}={}){
 const calls=[];
 const fetch=async(url,init={})=>{
  calls.push(`${init.method||'GET'} ${url.replace('https://tagmanager.googleapis.com/tagmanager/v2','')}`);
  assert.equal(init.headers.authorization,'Bearer ya29.token');
  if(status)return Response.json({error:{message:'The caller does not have permission',status:'PERMISSION_DENIED'}},{status});
  const path=new URL(url).pathname.replace('/tagmanager/v2','');const page=new URL(url).searchParams.get('pageToken');
  if(path==='/accounts')return Response.json(page?{account:[{accountId:'2',name:'Second'}]}:{account:[{accountId:'1',name:'First'}],nextPageToken:'p2'});
  if(path==='/accounts/1/containers/9')return Response.json({containerId:'9',publicId:'GTM-ABC123',name:'Shop',usageContext:['web']});
  if(path==='/accounts/1/containers/9/workspaces/4:quick_preview')return Response.json({compilerError,syncStatus:{mergeConflict:false,syncError:false}});
  if(path==='/accounts/1/containers/9/environments')return Response.json({environment:environments??[{type:'live',environmentId:'1'},{type:'workspace',workspaceId:'3',environmentId:'7',authorizationCode:'other'},{type:'workspace',workspaceId:'4',environmentId:'8',authorizationCode:'auth-code-secret'}]});
  return new Response('{}',{status:404});
 };
 return {gtm:tagManager('ya29.token',{fetch}),calls};
}

test('Tag Manager: pagination, preview tokens for the right workspace, clear errors',async()=>{
 const {gtm,calls}=tagManagerApi();
 assert.deepEqual((await gtm.accounts()).map(a=>a.accountId),['1','2']);
 assert.deepEqual(await gtm.previewTokens({accountId:'1',containerId:'9',workspaceId:'4'}),{auth:'auth-code-secret',preview:'env-8',workspaceId:'4',syncError:false});
 assert(calls.includes('POST /accounts/1/containers/9/workspaces/4:quick_preview'));
 await assert.rejects(tagManagerApi({compilerError:true}).gtm.previewTokens({accountId:'1',containerId:'9',workspaceId:'4'}),/does not compile/);
 await assert.rejects(tagManagerApi({environments:[]}).gtm.previewTokens({accountId:'1',containerId:'9',workspaceId:'4'}),/click Preview once/);
 await assert.rejects(tagManagerApi({status:403}).gtm.accounts(),/at least Edit access/);
 await assert.rejects(tagManagerApi({status:429}).gtm.accounts(),/request limit/);
 await assert.rejects(gtm.container('1/../2','9'),/Not a Tag Manager id/);
});

test('Tag Manager address, preview gtm.js address, verdicts and redaction',()=>{
 assert.deepEqual(parseGtmUrl('https://tagmanager.google.com/#/container/accounts/6001/containers/123/workspaces/7?orgId=x'),{accountId:'6001',containerId:'123',workspaceId:'7'});
 assert.deepEqual(parseGtmUrl('https://tagmanager.google.com/#/container/accounts/6001/containers/123'),{accountId:'6001',containerId:'123',workspaceId:null});
 assert.equal(parseGtmUrl('GTM-ABC123'),null);
 const tokens={auth:'auth-code-secret',preview:'env-8'};
 const url=new URL(previewGtmUrl('https://www.googletagmanager.com/gtm.js?id=GTM-ABC123&l=dataLayer',  'GTM-ABC123',tokens));
 assert.deepEqual([url.searchParams.get('gtm_auth'),url.searchParams.get('gtm_preview'),url.searchParams.get('gtm_cookies_win'),url.searchParams.get('l')],['auth-code-secret','env-8','x','dataLayer']);
 assert.ok(previewGtmUrl('https://metrics.shop.example/gtm.js?id=GTM-ABC123','GTM-ABC123',tokens));
 assert.equal(previewGtmUrl('https://www.googletagmanager.com/gtm.js?id=GTM-OTHER','GTM-ABC123',tokens),null);
 assert.equal(previewGtmUrl('https://www.googletagmanager.com/gtag/js?id=G-1','GTM-ABC123',tokens),null);
 const base={container:'GTM-ABC123',gtmJs:{rewritten:1,status:200},canary:'seen'};
 assert.equal(previewVerdict(base).ok,true);assert.equal(previewVerdict({...base,canary:'not configured'}).ok,true);
 for(const bad of [{gtmJs:{rewritten:0,status:null}},{gtmJs:{rewritten:1,status:404}},{canary:'not seen'}])assert.equal(previewVerdict({...base,...bad}).ok,false);
 assert.doesNotMatch(JSON.stringify(redact({a:'Bearer ya29.abc-def',b:'x auth-code-secret y'},['auth-code-secret'])),/ya29\.abc|auth-code-secret/);
});

import {findContainer,prepareWorkspace,containerIdsIn,canaryHtml,WORKSPACE_NAME,CANARY_TAG} from '../runtime/local/google.mjs';
// A Tag Manager stand-in that records every write.
function fakeGtm({containers,workspaces=[],tags=[]}){
 const writes=[];
 return {writes,
  accounts:async()=>[{accountId:'1'}],containers:async()=>containers,
  lookup:async id=>{const c=containers.find(x=>x.publicId===id);if(!c){const e=Error('not found');e.status=404;throw e;}return c;},
  workspaces:async()=>workspaces,
  createWorkspace:async(a,c,body)=>{writes.push(['workspace',body.name]);return {workspaceId:'9',...body};},
  tags:async()=>tags,
  createTag:async(a,c,w,body)=>{writes.push(['tag',w,body.name,body.firingTriggerId[0]]);return body;},
  updateTag:async(a,c,w,id,body)=>{writes.push(['update',w,id]);return body;}};
}
const web=(id,n)=>({accountId:'1',containerId:String(n),publicId:id,name:'Site '+n,usageContext:['web']});
test('automatic setup: the container comes from the page, else the only one, else ask',async()=>{
 assert.deepEqual(containerIdsIn('<script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC123"></script> GTM-ABC123 GTM-ZZ9999'),['GTM-ABC123','GTM-ZZ9999']);
 const two=fakeGtm({containers:[web('GTM-ABC123',1),web('GTM-DEF456',2),{...web('GTM-SRV111',3),usageContext:['server']}]});
 assert.equal((await findContainer(two,{pageIds:['GTM-DEF456','GTM-OTHER1']})).containerId,'2');
 assert.equal((await findContainer(two,{pageIds:[],publicId:'GTM-ABC123'})).containerId,'1');
 await assert.rejects(findContainer(two,{pageIds:[]}),/--container and one of yours: GTM-ABC123 \(Site 1\), GTM-DEF456/);
 await assert.rejects(findContainer(two,{pageIds:['GTM-NOTME1']}),/loads GTM-NOTME1, which your Google account cannot see/);
 await assert.rejects(findContainer(two,{pageIds:['GTM-SRV111']}),/cannot see/);   // server containers are never previewed here
 assert.equal((await findContainer(fakeGtm({containers:[web('GTM-ONLY11',5)]}),{pageIds:[]})).publicId,'GTM-ONLY11');
});
test('automatic setup: makes the workspace and canary tag once, and touches nothing else',async()=>{
 const fresh=fakeGtm({containers:[],workspaces:[{workspaceId:'1',name:'Default Workspace'}]});
 assert.deepEqual(await prepareWorkspace(fresh,{accountId:'1',containerId:'2',canary:'canary-1',print:()=>{}}),{workspaceId:'9'});
 assert.deepEqual(fresh.writes,[['workspace',WORKSPACE_NAME],['tag','9',CANARY_TAG,'2147479553']]);
 const ready=fakeGtm({containers:[],workspaces:[{workspaceId:'4',name:WORKSPACE_NAME}],tags:[{tagId:'7',name:CANARY_TAG,parameter:[{key:'html',value:canaryHtml('canary-1')}]}]});
 assert.deepEqual(await prepareWorkspace(ready,{accountId:'1',containerId:'2',canary:'canary-1',print:()=>{}}),{workspaceId:'4'});
 assert.deepEqual(ready.writes,[]);
 const other=fakeGtm({containers:[],workspaces:[{workspaceId:'4',name:WORKSPACE_NAME}],tags:[{tagId:'7',name:CANARY_TAG,parameter:[{key:'html',value:canaryHtml('old-1')}]}]});
 await prepareWorkspace(other,{accountId:'1',containerId:'2',canary:'canary-2',print:()=>{}});
 assert.deepEqual(other.writes,[['update','4','7']]);
 await assert.rejects(prepareWorkspace(fresh,{accountId:'1',containerId:'2',canary:"x';alert(1)//",print:()=>{}}),/only letters/);
 const full=fakeGtm({containers:[]});full.createWorkspace=async()=>{const e=Error('limit');e.status=400;throw e;};
 await assert.rejects(prepareWorkspace(full,{accountId:'1',containerId:'2',canary:'canary-1',print:()=>{}}),/room for three/);
});

test('preview: a workspace holding only the canary is pointed out', async()=>{
 const {describeStage}=await import('../runtime/local/preview.mjs');
 const line=describeStage({stage:'check',name:'Web container',status:'PASS',detail:'GTM-X "A", draft compiles: 1 tags, 0 triggers'});
 assert.match(line,/NOTE This workspace holds only the canary tag/);
 assert.doesNotMatch(describeStage({stage:'check',name:'Web container',status:'PASS',detail:'draft compiles: 40 tags'}),/NOTE/);
 assert.match(describeStage({stage:'step',n:1,action:'Page load',webTagsFired:['ZZ - Preview Canary']}),/Preview mode confirmed/);
});
