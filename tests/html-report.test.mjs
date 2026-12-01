import {test} from 'node:test';import assert from 'node:assert/strict';
import {htmlReport} from '../runtime/local/html-report.mjs';

const evidence={steps:[{id:'hero',expectedEvent:'cta_click'},{id:'nav',expectedEvent:'tab_view'}],events:[],
 hits:[{step:'initial',vendor:'ga4',event:'page_view',status:200},{step:'hero',vendor:'ga4',event:'cta_click',status:200},{step:'nav',vendor:'ga4',event:'scroll',status:503,failed:false}]};
const status={container:'GTM-ABC123',workspaceId:'4',gtmJs:{rewritten:1,status:200,via:'gtm.js'},containerLoaded:true,canary:'seen',pages:3};

test('a preview run becomes one self-contained page with the run, each step and each finding',()=>{
 const result={status:'FAIL',summary:{open:1,disposed:0},findings:[{step:'nav',kind:'request_failed',evidence:{event:'scroll',status:503}}]};
 const html=htmlReport({result,evidence,status,verdict:{ok:true,text:'Preview mode confirmed.'},when:new Date('2026-12-01T21:20:00Z')});
 assert.match(html,/^<!doctype html>/);assert.doesNotMatch(html,/<script|<link|src=/);
 assert.match(html,/GTM Preview Mode Automation/);assert.match(html,/Preview mode confirmed\./);assert.match(html,/GTM-ABC123/);
 assert.match(html,/Page load/);assert.match(html,/cta_click<\/td><td class="n">ga4 cta_click<\/td><td class="ok">1 × 200 ✓/);
 assert.match(html,/1 of 1 failed ✗/);assert.match(html,/request_failed/);assert.match(html,/2026-12-01 21:20 UTC/);
});

test('page text is escaped, so evidence cannot inject markup',()=>{
 const result={status:'FAIL',summary:{},findings:[{step:'<b>x</b>',kind:'page_error',evidence:{messages:['<img src=x onerror=alert(1)>']}}]};
 const html=htmlReport({result,evidence:{}});
 assert.doesNotMatch(html,/<img src=x/);assert.match(html,/&lt;img src=x/);assert.doesNotMatch(html,/<b>x<\/b>/);
});
