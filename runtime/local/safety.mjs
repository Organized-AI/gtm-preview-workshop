import{execFileSync}from'node:child_process';import{homedir}from'node:os';import{join}from'node:path';

// The only Chrome profile this runtime uses. Never the everyday one.
export const PROFILE=join(homedir(),'.gtm-preview-chrome');

// Command lines of running Chrome processes, per platform.
function chromeCommandLines(){
 if(process.platform==='win32'){
  const script="Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object { $_.CommandLine }";
  return execFileSync('powershell',['-NoProfile','-Command',script],{encoding:'utf8'}).split(/\r?\n/);
 }
 const name=process.platform==='darwin'?'Google Chrome':'chrome';
 return execFileSync('ps',['ax','-o','command='],{encoding:'utf8'}).split('\n').filter(line=>line.includes(name));
}

// Refuse to drive whatever is on port 9222 unless it is the dedicated Chrome.
export function assertDedicatedChrome(){
 const profiles=[`--user-data-dir=${PROFILE}`,`--user-data-dir="${PROFILE}"`];
 if(!chromeCommandLines().some(line=>profiles.some(p=>line.includes(p))&&line.includes('--remote-debugging-port=9222')))throw Error('Dedicated Chrome ownership unverified');
}

// Scrub credentials from anything about to be written. `extra` adds secrets held only in
// memory, such as a Google access token or a preview authorization code.
export function redact(value,extra=[]){
 const secrets=[...Object.entries(process.env).filter(([k,v])=>/(TOKEN|SECRET|PASSWORD|API_KEY|GTM_AUTH|GTM_PREVIEW|ADMIN_BEARER)/.test(k)&&v&&v.length>=6).map(([,v])=>v),...extra.filter(s=>typeof s==='string'&&s.length>=6)];
 function clean(v){if(typeof v==='string'){for(const secret of secrets)v=v.split(secret).join('[redacted]');return v.replace(/(gtm_auth|gtm_preview|access_token|api_key|authorization|cookie)([=:"\s]+)[^\s&"}]+/gi,'$1$2[redacted]').replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,'[redacted]').replace(/ya29\.[A-Za-z0-9._-]+/g,'[redacted]');}if(Array.isArray(v))return v.map(clean);if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,clean(x)]));return v;}
 return clean(value);
}
