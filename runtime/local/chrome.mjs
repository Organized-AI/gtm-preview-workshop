// Start the dedicated Chrome (its own profile, port 9222) if it is not already running.
// The cross-platform equivalent of launch-chrome.sh. It never stops or restarts Chrome,
// and never touches the everyday Chrome profile.
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:net';
import {PROFILE,assertDedicatedChrome} from './safety.mjs';

export const ENDPOINT='http://127.0.0.1:9222';
const FLAGS=['--remote-debugging-address=127.0.0.1','--remote-debugging-port=9222',`--user-data-dir=${PROFILE}`,'--no-first-run','--no-default-browser-check','about:blank'];

export async function listening(){
 try{return (await fetch(`${ENDPOINT}/json/version`,{signal:AbortSignal.timeout(2000)})).ok;}catch{return false;}
}

function chromeBinary(){
 const candidates=process.platform==='win32'
  ?[process.env.PROGRAMFILES,process.env['PROGRAMFILES(X86)'],process.env.LOCALAPPDATA].filter(Boolean).map(dir=>join(dir,'Google','Chrome','Application','chrome.exe'))
  :['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/opt/google/chrome/chrome'];
 return candidates.find(existsSync)??null;
}

// Resolves 'running' or 'started'. Throws when port 9222 belongs to something else.
export async function ensureChrome(){
 if(await listening()){assertDedicatedChrome();return 'running';}
 await mkdir(PROFILE,{recursive:true});
 if(process.platform==='darwin'){
  // A Chrome started as a child of this process would close with it; `open -n` does not.
  spawn('open',['-n','-a','Google Chrome','--args',...FLAGS],{stdio:'ignore',detached:true}).unref();
 }else{
  const binary=chromeBinary();
  if(!binary)throw Error('Google Chrome was not found. Install it from google.com/chrome and run again.');
  spawn(binary,FLAGS,{stdio:'ignore',detached:true}).unref();
 }
 for(let attempt=0;attempt<60;attempt++){
  if(await listening()){assertDedicatedChrome();return 'started';}
  await new Promise(resolve=>setTimeout(resolve,250));
 }
 throw Error('The dedicated Chrome did not start. Close any Chrome window that uses the profile ~/.gtm-preview-chrome and run again.');
}

// A headless Chrome with a throwaway profile, for everything that is not GTM Preview itself:
// the built-in fixture, the tests and the report checks. It has no window, so the dedicated
// Chrome window only ever shows a real Preview run. `browser.endpoint` is its own debugging
// address (a free loopback port, never 9222). Closing the browser ends the process.
export async function backgroundChrome(){
 const {chromium}=await import('playwright-core');
 const port=await new Promise((resolve,reject)=>{const s=createServer();s.once('error',reject);s.listen(0,'127.0.0.1',()=>{const {port}=s.address();s.close(()=>resolve(port));});});
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--remote-debugging-address=127.0.0.1',`--remote-debugging-port=${port}`]});
 browser.endpoint=`http://127.0.0.1:${port}`;
 return browser;
}

if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 try{console.log((await ensureChrome())==='started'?'Dedicated Chrome started on port 9222.':'Dedicated Chrome already running on port 9222.');}
 catch(error){console.error(error.message);process.exitCode=1;}
}
