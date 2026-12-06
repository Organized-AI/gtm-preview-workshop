import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,statSync,existsSync,readdirSync,readFileSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {heldToken,holdToken,forgetToken} from '../runtime/local/token-helper.mjs';

const socket=process.platform==='win32'?`\\\\.\\pipe\\gtm-preview-test-${process.pid}`:join(mkdtempSync(join(tmpdir(),'gp-')),'s.sock');
const service='https://signin.example';

test('token helper: one sign-in serves later runs, from memory only, and can be forgotten',async()=>{
 assert.equal(await heldToken({service,socket}),null,'nothing held before the first sign-in');
 assert.equal(await holdToken({accessToken:'tok-123456789',expiresIn:3600,service,socket}),true);
 const held=await heldToken({service,socket});
 assert.equal(held.accessToken,'tok-123456789');assert.ok(held.expiresIn>3500);
 assert.equal(await heldToken({service:'https://other.example',socket}),null,'another sign-in service gets nothing');
 if(process.platform!=='win32'){
  assert.equal(statSync(socket).mode&0o777,0o600,'only this user can open the socket');
  const dir=join(socket,'..');assert.deepEqual(readdirSync(dir),['s.sock'],'nothing but the socket on disk');
 }
 assert.equal(await heldToken({service,socket,now:()=>Date.now()+3600e3-60e3}),null,'a token about to expire is not handed out');
 assert.equal(await forgetToken({socket}),true);
 assert.equal(await heldToken({service,socket}),null,'forgotten');
 if(process.platform!=='win32'){await new Promise(r=>setTimeout(r,100));assert.equal(existsSync(socket),false);}
});
