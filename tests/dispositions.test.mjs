import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,readdir,readFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {check,markdown} from '../runtime/local/checks.mjs';
import {findingKey,applyDispositions,containerDir,setDisposition,loadDispositions,clearDisposition} from '../runtime/local/dispositions.mjs';

const observations={events:[],hits:[{step:'buy',vendor:'ga4',event:'purchase',params:{},status:500}],messages:[{step:'buy',payload:{tag:'meta',fired:true}}],console:[],steps:[{id:'buy'}]};

test('key ignores volatile evidence and separates different findings',()=>{
 const a={step:'buy',kind:'request_failed',evidence:{event:'purchase',status:500}};
 assert.equal(findingKey(a),findingKey({...a,evidence:{event:'purchase',status:503,failed:true}}));
 assert.notEqual(findingKey(a),findingKey({...a,step:'cart'}));
 assert.notEqual(findingKey(a),findingKey({...a,evidence:{event:'refund',status:500}}));
 assert.equal(findingKey({step:'s',kind:'parameters_missing',evidence:{event:'e',missing:['a','b']}}),findingKey({step:'s',kind:'parameters_missing',evidence:{event:'e',missing:['b','a']}}));
});

test('disposed findings stay visible and stop failing; open ones still fail',()=>{
 const base=check(observations);assert.equal(base.status,'FAIL');assert.equal(base.findings.length,2);
 const [first,second]=base.findings.map(findingKey);
 const one=applyDispositions(base,{[first]:{state:'accepted',reason:'client name here'}});
 assert.equal(one.status,'FAIL');assert.equal(one.findings.length,2);assert.equal(one.findings[0].disposition,'accepted');assert.deepEqual([one.summary.open,one.summary.disposed],[1,1]);
 const both=applyDispositions(base,{[first]:{state:'accepted'},[second]:{state:'wont_fix'},aaaaaaaaaaaa:{state:'expected'}});
 assert.equal(both.status,'PASS');assert.equal(both.findings.length,2);assert.equal(both.summary.stale_dispositions,1);
 // The reason never reaches the report.
 assert.doesNotMatch(JSON.stringify(one)+markdown(one),/client name here/);
 assert.match(markdown(one),/\| accepted \|/);assert.match(markdown(one),/\| open \|/);
});

test('no dispositions: report shape and markdown are unchanged',()=>{
 const base=check(observations);assert.equal(base.findings[0].key,undefined);assert.match(markdown(base),/\| Step \| Finding \| Evidence \|/);
 assert.equal(applyDispositions(base,{bad:{state:'nonsense'}}).status,'FAIL');
});

test('local store: salted directory, set, list, clear, validation',async()=>{
 const root=await mkdtemp(join(tmpdir(),'gtm-disp-'));const dir=await containerDir('GTM-TEST123',root);
 assert.equal(dir,await containerDir('GTM-TEST123',root));assert.notEqual(dir,await containerDir('GTM-OTHER',root));assert.doesNotMatch(dir,/GTM-TEST123/);
 await setDisposition(dir,'0123456789ab','false_positive','why');assert.equal((await loadDispositions(dir))['0123456789ab'].state,'false_positive');
 await assert.rejects(setDisposition(dir,'0123456789ab','ignored'));await assert.rejects(setDisposition(dir,'../x','accepted'));
 assert.equal(await clearDisposition(dir,'0123456789ab'),true);assert.deepEqual(await loadDispositions(dir),{});
 assert.deepEqual((await readdir(root)).sort(),[dir.split('/').at(-1),'salt'].sort());assert.doesNotMatch(await readFile(join(root,'salt'),'utf8'),/GTM/);
});
