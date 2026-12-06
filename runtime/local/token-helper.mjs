// Sign in once per session. The first run hands its Google access token to this small
// background helper, which keeps it in memory only and answers later runs on a local
// socket that only this user can open. It exits when the token expires (at most an hour),
// so nothing outlives the token and nothing is written to disk but the socket itself.
//
//   node runtime/local/token-helper.mjs serve   (started by the tool; reads the token on stdin)
//   node runtime/local/token-helper.mjs stop    (forget the sign-in now)
import {createServer,request} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdirSync,chmodSync,rmSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const DIR=join(homedir(),'.gtm-preview');
// A Unix socket in a folder only this user can open; on Windows a named pipe for this user.
export const SOCKET=process.platform==='win32'?`\\\\.\\pipe\\gtm-preview-${process.env.USERNAME||'user'}`:join(DIR,'signin.sock');
const MARGIN_MS=5*60*1000;   // never hand out a token that expires during a run's first minutes

function call(method,path,body,{socket=SOCKET,timeoutMs=2000}={}){
 return new Promise(resolve=>{
  const req=request({socketPath:socket,method,path,headers:{'content-type':'application/json'},timeout:timeoutMs},res=>{let data='';res.on('data',d=>data+=d);res.on('end',()=>{try{resolve({status:res.statusCode,body:JSON.parse(data||'{}')});}catch{resolve(null);}});});
  req.on('error',()=>resolve(null));req.on('timeout',()=>{req.destroy();resolve(null);});
  req.end(body?JSON.stringify(body):undefined);
 });
}

// A token from the helper for this sign-in service, or null. Never throws.
export async function heldToken({service,socket,now=Date.now}={}){
 const r=await call('GET','/token',null,{socket});
 if(r?.status!==200||!r.body.accessToken||r.body.service!==service)return null;
 if(r.body.expiresAt-now()<MARGIN_MS)return null;
 return {accessToken:r.body.accessToken,expiresIn:Math.floor((r.body.expiresAt-now())/1000)};
}

// Start a helper holding this token. Returns once it answers, or false if it could not start.
export async function holdToken({accessToken,expiresIn,service,socket=SOCKET}){
 await call('POST','/stop',null,{socket});   // replace an older sign-in
 const child=spawn(process.execPath,[fileURLToPath(import.meta.url),'serve',socket],{detached:true,stdio:['pipe','ignore','ignore']});
 child.stdin.end(JSON.stringify({accessToken,expiresAt:Date.now()+Number(expiresIn||3600)*1000,service}));
 child.unref();
 for(let i=0;i<40;i++){if((await call('GET','/health',null,{socket}))?.status===200)return true;await new Promise(r=>setTimeout(r,50));}
 return false;
}

export async function forgetToken({socket=SOCKET}={}){return !!(await call('POST','/stop',null,{socket}));}

export function serve(held,socket=SOCKET){
 const server=createServer((req,res)=>{
  const send=(status,body)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body));};
  if(req.method==='GET'&&req.url==='/health')return send(200,{ok:true});
  if(req.method==='GET'&&req.url==='/token')return Date.now()<held.expiresAt?send(200,held):send(410,{error:'expired'});
  if(req.method==='POST'&&req.url==='/stop'){send(200,{stopped:true});return stop();}
  send(404,{error:'not found'});
 });
 const stop=()=>{held.accessToken=null;server.close();if(process.platform!=='win32')rmSync(socket,{force:true});setTimeout(()=>process.exit(0),50).unref();};
 if(process.platform!=='win32'){mkdirSync(DIR,{recursive:true,mode:0o700});chmodSync(DIR,0o700);rmSync(socket,{force:true});}
 server.listen(socket,()=>{if(process.platform!=='win32')chmodSync(socket,0o600);});
 setTimeout(stop,Math.max(0,held.expiresAt-Date.now())).unref();
 return server;
}

if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 const [cmd,socket=SOCKET]=process.argv.slice(2);
 if(cmd==='serve'){
  let input='';process.stdin.on('data',d=>input+=d);
  process.stdin.on('end',()=>{let held;try{held=JSON.parse(input);}catch{process.exit(1);}if(!held.accessToken)process.exit(1);serve(held,socket);});
 }else if(cmd==='stop'){console.log(await forgetToken({socket})?'Signed out: the held Google sign-in is forgotten.':'No sign-in was held.');}
 else{console.error('Usage: node runtime/local/token-helper.mjs stop');process.exitCode=2;}
}
