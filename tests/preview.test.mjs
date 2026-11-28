import {test} from 'node:test';import assert from 'node:assert/strict';import {chromium} from 'playwright-core';
import {runPreview,previewVerdict} from '../runtime/local/preview.mjs';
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
  assert.deepEqual(run.status,{container:'GTM-ABC123',workspaceId:'4',gtmJs:{rewritten:2,status:200},containerLoaded:true,canary:'seen',pages:2});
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
  assert.equal(run.status.gtmJs.rewritten,0);assert.equal(run.status.canary,'not seen');assert.deepEqual(fake.seen,[null]);
  assert.match(previewVerdict(run.status).text,/never requested gtm\.js for GTM-NOTHERE/);
 }finally{await page?.close();await fake.close();await browser.close();}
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
