import {test} from 'node:test';import assert from 'node:assert/strict';import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {runPreview,previewVerdict,isContainerScript,buildHasCanary} from '../runtime/local/preview.mjs';
import {check} from '../runtime/local/checks.mjs';

// A whole site, its container and GA4, served inside the dedicated Chrome: no network.
// The container's gtm.js answers with the draft only when the preview tokens are right.
const TOKENS={auth:'auth-code-secret',preview:'env-8',workspaceId:'4'};
const html=title=>`<!doctype html><title>${title}</title><a id="about" href="/about">About</a><script>window.dataLayer=window.dataLayer||[];</script><script async src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC123"></script>`;
const gtmJs=draft=>`window.google_tag_manager={'GTM-ABC123':{}};${draft?"window.__gtmPreviewCanary='canary-1';dataLayer.push({event:'gtm_preview_canary',canary:'canary-1'});":''}fetch('https://www.google-analytics.com/g/collect?v=2&tid=G-TEST&en=page_view&ep.currency=USD');`;
async function site(context){
 const seen=[];
 const handlers=[
  ['https://shop.test/**',route=>route.fulfill({contentType:'text/html',body:html(new URL(route.request().url()).pathname)})],
  ['https://www.googletagmanager.com/gtm.js*',route=>{const q=new URL(route.request().url()).searchParams;seen.push(q.get('gtm_auth'));route.fulfill({contentType:'application/javascript',body:gtmJs(q.get('gtm_auth')===TOKENS.auth&&q.get('gtm_preview')===TOKENS.preview)});}],
  ['https://www.google-analytics.com/**',route=>route.fulfill({status:204})],
 ];
 for(const [pattern,handler]of handlers)await context.route(pattern,handler);
 return {seen,close:async()=>{for(const [pattern,handler]of handlers)await context.unroute(pattern,handler);}};
}

test('preview mode: the draft loads with the tokens, each page is a step, and no token is recorded',async()=>{
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');const context=browser.contexts()[0];const fake=await site(context);let page;
 try{
  const run=await runPreview({context,site:'https://shop.test/',publicId:'GTM-ABC123',tokens:TOKENS,canary:'canary-1',settleMs:300,waitForUser:async p=>{await p.click('#about');await p.waitForURL('**/about');await p.waitForTimeout(300);}});
  page=run.page;
  assert.deepEqual(run.status,{container:'GTM-ABC123',workspaceId:'4',gtmJs:{rewritten:2,status:200,via:'gtm.js'},containerLoaded:true,canary:'seen',pages:2});
  assert.equal(previewVerdict(run.status).ok,true);
  assert.deepEqual(fake.seen,['auth-code-secret','auth-code-secret']);
  assert.deepEqual(run.observations.hits.filter(h=>h.vendor==='ga4').map(h=>h.step),['page-1','page-2']);
  // The same page_view on two pages is not a duplicate.
  assert.equal(check(run.observations).findings.filter(f=>f.kind==='duplicate_hits').length,0);
  assert.doesNotMatch(JSON.stringify(run.observations),/auth-code-secret|env-8/);
 }finally{await page?.close();await fake.close();await browser.close();}
});

test('preview mode: a container that is not on the page is reported, and the live build gets no tokens',async()=>{
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');const context=browser.contexts()[0];const fake=await site(context);let page;
 try{
  const run=await runPreview({context,site:'https://shop.test/',publicId:'GTM-NOTHERE',tokens:TOKENS,canary:'canary-1',settleMs:300});page=run.page;
  assert.equal(run.status.gtmJs.rewritten,0);assert.equal(run.status.canary,'not seen');assert(!fake.seen.includes('auth-code-secret'));
  assert.match(previewVerdict(run.status).text,/never loaded GTM-NOTHERE/);
 }finally{await page?.close();await fake.close();await browser.close();}
});

test('a canary the page will not run still proves the draft was served',async()=>{
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');const context=browser.contexts()[0];let page;
 // The draft carries the canary as text it would inject, as Tag Manager does for a Custom HTML tag; nothing runs it.
 const blocked=draft=>`window.google_tag_manager={'GTM-ABC123':{}};${draft?'var html="<script>window.__gtmPreviewCanary=\\"canary-1\\";</script>";':''}`;
 const handlers=[
  ['https://shop.test/**',route=>route.fulfill({contentType:'text/html',body:html('/')})],
  ['https://www.googletagmanager.com/gtm.js*',route=>route.fulfill({contentType:'application/javascript',body:blocked(new URL(route.request().url()).searchParams.get('gtm_auth')===TOKENS.auth)})],
 ];
 for(const [pattern,handler]of handlers)await context.route(pattern,handler);
 try{
  const run=await runPreview({context,site:'https://shop.test/',publicId:'GTM-ABC123',tokens:TOKENS,canary:'canary-1',settleMs:300});page=run.page;
  assert.equal(run.status.canary,'in the draft, did not run');
  const verdict=previewVerdict(run.status);assert.equal(verdict.ok,true);assert.match(verdict.text,/draft was served/);
  assert.equal(buildHasCanary(blocked(true),'canary-2'),false);assert.equal(buildHasCanary(blocked(false),'canary-1'),false);
 }finally{await page?.close();for(const [pattern,handler]of handlers)await context.unroute(pattern,handler);await browser.close();}
});

test('preview mode with a journey: the safe-click guard and the preview rewrite both apply',async()=>{
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');const context=browser.contexts()[0];const fake=await site(context);let page;
 try{
  const journey={pageBudget:3,actions:[{id:'about',type:'click',selector:'#about'}]};
  const run=await runPreview({context,site:'https://shop.test/',publicId:'GTM-ABC123',tokens:TOKENS,journey,settleMs:300});page=run.page;
  assert.equal(run.status.gtmJs.rewritten,2);assert.equal(run.status.canary,'not configured');
  assert.deepEqual(run.observations.steps.map(s=>s.id),['about']);assert.deepEqual(fake.seen,['auth-code-secret','auth-code-secret']);
 }finally{await page?.close();await fake.close();await browser.close();}
});

test('preview mode through a custom loader: the container is recognised by its content and replaced with the draft',async()=>{
 // A real local server, because the loader path fetches scripts over the network.
 const seen=[];const js={'content-type':'application/javascript'};
 const server=createServer((req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1');seen.push(u.pathname+(u.searchParams.get('gtm_auth')?'?tokens':''));
  if(u.pathname==='/')return res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><title>x</title><script>window.dataLayer=[];</script><script src="/other.js"></script><script async src="/zayx.js?1x5=opaque"></script>');
  if(u.pathname==='/other.js')return res.writeHead(200,js).end('window.__other=1;');
  // The loader serves the live container from an address that names neither gtm.js nor the id.
  if(u.pathname==='/zayx.js')return res.writeHead(200,js).end("window.google_tag_manager={'GTM-ABC123':{}};window.__build='live';");
  if(u.pathname==='/gtm.js'&&u.searchParams.get('gtm_auth')==='auth-code-secret'&&u.searchParams.get('gtm_preview')==='env-8')return res.writeHead(200,js).end("window.google_tag_manager={'GTM-ABC123':{}};window.__build='draft';window.__gtmPreviewCanary='canary-1';");
  res.writeHead(404).end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');const context=browser.contexts()[0];let page;
 try{
  const run=await runPreview({context,site:origin+'/',publicId:'GTM-ABC123',tokens:TOKENS,canary:'canary-1',settleMs:300,gtmOrigin:origin});page=run.page;
  assert.deepEqual(run.status.gtmJs,{rewritten:1,status:200,via:'custom loader'});assert.equal(run.status.canary,'seen');
  assert.equal(await page.evaluate(()=>window.__build),'draft');assert.equal(await page.evaluate(()=>window.__other),1);
  assert(seen.includes('/gtm.js?tokens'));assert.equal(previewVerdict(run.status).ok,true);
  assert.doesNotMatch(JSON.stringify(run.observations),/auth-code-secret/);
 }finally{await page?.close();await browser.close();server.close();server.closeAllConnections();}
});

test('container scripts are recognised by content, not by address',()=>{
 assert.equal(isContainerScript("x.google_tag_manager={'GTM-ABC123':1}",'GTM-ABC123'),true);
 assert.equal(isContainerScript("x.google_tag_manager={'GTM-OTHER':1}",'GTM-ABC123'),false);
 assert.equal(isContainerScript("var id='GTM-ABC123'",'GTM-ABC123'),false);
});
