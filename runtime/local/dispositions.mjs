// Operator decisions about findings, kept per container in local files only.
// A disposed finding stays in the report, marked with its state; it just stops
// failing the audit. Nothing here is sent to the worker: the reason text and the
// container id never leave .gtm-preview/.
import {createHash,randomBytes} from 'node:crypto';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {identityOf,fails} from './checks.mjs';

export const STATES=['accepted','false_positive','expected','wont_fix'];
const ROOT='.gtm-preview';
const sha=text=>createHash('sha256').update(text).digest('hex');

// Stable id for "the same finding" across runs: kind, step and the identity
// fields its check declares in checks.mjs.
export function findingKey(f){
 return sha(JSON.stringify([f.kind,f.step,identityOf(f)])).slice(0,12);
}

// Directory name for a container: a salted hash, so the folder does not name the client.
export async function containerDir(publicId,root=ROOT){
 await mkdir(root,{recursive:true});
 let salt;try{salt=(await readFile(`${root}/salt`,'utf8')).trim();}catch{salt=randomBytes(16).toString('hex');await writeFile(`${root}/salt`,salt+'\n',{mode:0o600});}
 return `${root}/${sha(`${salt}:${publicId}`).slice(0,16)}`;
}

export async function loadDispositions(dir){
 try{const j=JSON.parse(await readFile(`${dir}/dispositions.json`,'utf8'));return j&&typeof j==='object'&&!Array.isArray(j)?j:{};}catch{return {};}
}

export async function setDisposition(dir,key,state,reason=''){
 if(!/^[0-9a-f]{12}$/.test(key))throw Error('Key must be the 12-character finding key from the report');
 if(!STATES.includes(state))throw Error(`State must be one of: ${STATES.join(', ')}`);
 const all=await loadDispositions(dir);all[key]={state,reason:String(reason).slice(0,500),at:new Date().toISOString()};
 await mkdir(dir,{recursive:true});await writeFile(`${dir}/dispositions.json`,JSON.stringify(all,null,2)+'\n');return all[key];
}

export async function clearDisposition(dir,key){
 const all=await loadDispositions(dir);const had=key in all;delete all[key];
 if(had)await writeFile(`${dir}/dispositions.json`,JSON.stringify(all,null,2)+'\n');return had;
}

// Mark findings with their disposition and recompute status. Every finding is
// kept. Only the state goes into the report; the reason stays in the local file.
// `stale` counts dispositions that matched nothing this run (fixed, or the
// finding changed shape), so an old baseline is noticed rather than trusted.
export function applyDispositions(result,dispositions={}){
 const used=new Set();
 const findings=result.findings.map(f=>{
  const key=findingKey(f);const d=dispositions[key];
  if(d&&STATES.includes(d.state)){used.add(key);return {...f,key,disposition:d.state};}
  return {...f,key};
 });
 const open=findings.filter(f=>!f.disposition&&fails(f.kind)).length;
 const disposed=findings.filter(f=>f.disposition).length;
 const stale=Object.keys(dispositions).filter(k=>!used.has(k)).length;
 return {...result,status:open?'FAIL':'PASS',findings,summary:{...result.summary,open,disposed,stale_dispositions:stale}};
}

// CLI: node runtime/local/dispositions.mjs set <key> <state> [reason] | clear <key> | list
// The container comes from GTM_PUBLIC_ID.
if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 const [cmd,key,state,...reason]=process.argv.slice(2);
 try{
  if(!process.env.GTM_PUBLIC_ID)throw Error('GTM_PUBLIC_ID is required');
  const dir=await containerDir(process.env.GTM_PUBLIC_ID);
  if(cmd==='set'){const d=await setDisposition(dir,key,state,reason.join(' '));console.log(`${key}: ${d.state}`);}
  else if(cmd==='clear')console.log(await clearDisposition(dir,key)?`${key}: cleared`:`${key}: not found`);
  else if(cmd==='list')for(const [k,d]of Object.entries(await loadDispositions(dir)))console.log(`${k}  ${d.state}  ${d.at}  ${d.reason}`);
  else throw Error('Usage: dispositions.mjs set <key> <state> [reason] | clear <key> | list');
 }catch(error){console.error(error.message);process.exitCode=2;}
}
