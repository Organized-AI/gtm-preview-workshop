import{test}from'node:test';import assert from'node:assert/strict';import{readOption}from'../runtime/local/cli-args.mjs';
test('space form',()=>assert.equal(readOption(['--site','https://a.example','--allow-unflagged','google-ccm'],'--allow-unflagged'),'google-ccm'));
test('equals form',()=>assert.equal(readOption(['--site=https://a.example','--allow-unflagged=google-ccm,meta'],'--allow-unflagged'),'google-ccm,meta'));
test('value containing =',()=>assert.equal(readOption(['--gtm-url=https://x/?a=1'],'--gtm-url'),'https://x/?a=1'));
test('absent uses fallback',()=>{assert.equal(readOption(['--site','x'],'--out'),undefined);assert.equal(readOption([],'--out','reports'),'reports');});
test('prefix of another option is not matched',()=>assert.equal(readOption(['--sitemap=1'],'--site'),undefined));
