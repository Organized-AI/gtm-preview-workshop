import {test} from 'node:test';import assert from 'node:assert/strict';import {chromium} from 'playwright-core';import {startFixture} from '../fixture/server.mjs';import {observe,frameOf} from '../runtime/local/observers.mjs';
test('pre-script events, all vendors, iframe and new tabs captured via CDP',async()=>{
 const server=await startFixture(0);const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');const context=browser.contexts()[0];const tap=await observe(context);const pages=[];
 try{const url=`http://127.0.0.1:${server.address().port}`;const page=await context.newPage();pages.push(page);await page.goto(url);await page.locator('[data-action=vendors]').click();await page.frameLocator('iframe').locator('button').click();const second=await context.newPage();pages.push(second);await second.goto(url+'/contact');await page.waitForTimeout(200);await tap.flush();
 assert.deepEqual([...new Set(tap.observations.hits.map(x=>x.vendor))].sort(),['ads','floodlight','ga4','meta','sgtm','tiktok']);assert(tap.observations.events.some(x=>x.event==='page_view'));assert(tap.observations.events.some(x=>x.event==='frame_event'&&x.frame==='iframe'));assert(tap.observations.hits.some(x=>x.frame==='iframe'));assert(tap.observations.events.filter(x=>x.event==='page_view').length>=4);
 const {mkdir,writeFile}=await import('node:fs/promises');await mkdir('reports/phase3',{recursive:true});await writeFile('reports/phase3/observations.json',JSON.stringify(tap.observations,null,2));
 }finally{await Promise.all(pages.map(p=>p.close()));await browser.close();server.close();server.closeAllConnections();}
});
test('service-worker requests have no frame: site workers are labelled, extension workers ignored',()=>{
 const noFrame=()=>{throw Error('Service Worker requests do not have an associated frame.');};
 assert.equal(frameOf({serviceWorker:()=>null,frame:()=>({parentFrame:()=>null})}),'main');
 assert.equal(frameOf({serviceWorker:()=>null,frame:()=>({parentFrame:()=>({})})}),'iframe');
 assert.equal(frameOf({serviceWorker:()=>({url:()=>'https://shop.example/sw.js'}),frame:noFrame}),'service_worker');
 assert.equal(frameOf({serviceWorker:()=>({url:()=>'chrome-extension://abc/background.js'}),frame:noFrame}),null);
 assert.equal(frameOf({serviceWorker:()=>null,frame:noFrame}),'service_worker');
});
