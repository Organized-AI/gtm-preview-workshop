// Google sign-in for GTM Preview. Credentials live in a dedicated gcloud config directory so the
// user's default Application Default Credentials are never replaced. Tokens stay in process memory.
import {execFileSync,spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

export const CONFIG_DIR=process.env.GTM_PREVIEW_GCLOUD_CONFIG||join(homedir(),'.config/gcloud-gtm-preview');
export const CLIENT_FILE=process.env.GTM_OAUTH_CLIENT_FILE||join(homedir(),'.config/gtm-preview/oauth-client.json');
// Preview needs read access plus edit.containers (quick_preview compiles a workspace).
// Deliberately no edit.containerversions or publish scope: this login cannot release a container.
export const REQUIRED_SCOPES=['https://www.googleapis.com/auth/tagmanager.readonly','https://www.googleapis.com/auth/tagmanager.edit.containers'];
const LOGIN_SCOPES=['openid','https://www.googleapis.com/auth/userinfo.email','https://www.googleapis.com/auth/cloud-platform',...REQUIRED_SCOPES];
const env={...process.env,CLOUDSDK_CONFIG:CONFIG_DIR};

export class AuthError extends Error{}
export const SETUP=`Google sign-in needs a Desktop OAuth client (gcloud's built-in client cannot request Tag Manager scopes):
  1. In a Google Cloud project, enable the Tag Manager API.
  2. APIs & Services > Credentials > Create OAuth client ID > Desktop app. Download the JSON.
  3. Save it as ${CLIENT_FILE} (or set GTM_OAUTH_CLIENT_FILE).
  4. Run: npm run preview:login`;

export function hasGcloud(){try{execFileSync('gcloud',['--version'],{stdio:'ignore'});return true;}catch{return false;}}

export function accessToken(){
  // A token handed over by the caller (the workshop's hosted sign-in) wins over gcloud. Memory only.
  if(process.env.GTM_PREVIEW_ACCESS_TOKEN)return process.env.GTM_PREVIEW_ACCESS_TOKEN;
  if(!hasGcloud())throw new AuthError('The Google Cloud CLI (gcloud) is not installed. Install it, then run: npm run preview:login');
  try{return execFileSync('gcloud',['auth','application-default','print-access-token'],{encoding:'utf8',env,stdio:['ignore','pipe','ignore']}).trim();}
  catch{throw new AuthError('Not signed in to Google for GTM Preview. Run: npm run preview:login');}
}

export async function tokenInfo(token){
  const r=await fetch('https://oauth2.googleapis.com/tokeninfo?access_token='+encodeURIComponent(token));
  if(!r.ok)throw new AuthError('Google rejected the stored sign-in. Run: npm run preview:login');
  const d=await r.json();
  const scopes=(d.scope||'').split(' ');
  return {email:d.email||null,scopes,missing:REQUIRED_SCOPES.filter(s=>!scopes.includes(s)),expiresIn:Number(d.expires_in)||null};
}

export function login(){
  if(!hasGcloud())throw new AuthError('The Google Cloud CLI (gcloud) is not installed.');
  if(!existsSync(CLIENT_FILE))throw new AuthError(SETUP);
  const r=spawnSync('gcloud',['auth','application-default','login',`--client-id-file=${CLIENT_FILE}`,`--scopes=${LOGIN_SCOPES.join(',')}`],{stdio:'inherit',env});
  if(r.status!==0)throw new AuthError('Google sign-in did not complete.');
}

// GTM API client with backoff for the per-user rate limit. Errors never include the token.
export function gtmApi(token){
  return async function api(path,{method='GET',body}={}){
    for(let attempt=0;;attempt++){
      const r=await fetch('https://tagmanager.googleapis.com/tagmanager/v2/'+path,{method,headers:{Authorization:'Bearer '+token,...(body?{'content-type':'application/json'}:{})},body:body&&JSON.stringify(body)});
      if((r.status===429||r.status>=500)&&attempt<4){await new Promise(res=>setTimeout(res,1500*2**attempt));continue;}
      const d=await r.json().catch(()=>({}));
      if(!r.ok){const e=new Error(`GTM API ${method} ${path.split('?')[0].split('/').slice(-2).join('/')} ${r.status} ${d.error?.status||''}`.trim());e.status=r.status;throw e;}
      return d;
    }
  };
}

if(import.meta.url===`file://${process.argv[1]}`){
  try{login();const info=await tokenInfo(accessToken());console.log(info.missing.length?`Signed in, but missing scopes: ${info.missing.join(', ')}`:'Signed in to Google for GTM Preview.');}
  catch(e){console.error(e.message);process.exit(1);}
}
