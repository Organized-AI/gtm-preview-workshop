// Preserve measurement fields only. Raw URLs, cookies, headers and user values never enter reports.
import {vendorOf} from '../../mod/hooks/vendors.mjs';
import {collectionShape,directGoogle} from './sgtm-target.mjs';
const fields=new Set(['en','event','ev','event_name','value','currency','transaction_id','items','item_id','tid','send_to','label','cat','type','analytics_storage','ad_storage']);
// Requests the shared table does not recognise but this runtime always has.
// Unifying these with mod/hooks/vendors.mjs would change which hits the Kernel
// ladder counts (and so T4), which is why they are still separate.
function localOnly(host,path){
 if(/tiktok\.com$/.test(host))return 'tiktok';
 if(/doubleclick\.net$/.test(host)&&/activity/.test(path))return 'floodlight';
 if(/(googleadservices\.com|google\.com|doubleclick\.net)$/.test(host)&&/conversion/.test(path))return 'ads';
 if(/google-analytics\.com$/.test(host)&&/collect/.test(path))return 'ga4';
}
// A tagging server is named by its origin, or by origin plus a path when it shares the
// site's own domain (https://example.com/metrics): then only that path counts.
function onTaggingServer(u,server){
 if(!server)return false;
 let s;try{s=new URL(server);}catch{return false;}
 const prefix=s.pathname.replace(/\/+$/,'');
 return u.origin===s.origin&&(prefix===''||u.pathname===prefix||u.pathname.startsWith(prefix+'/'));
}
const withPrefix=(origin,prefix)=>{if(!origin||!prefix)return undefined;try{return new URL(origin).origin+'/'+String(prefix).replace(/^\/+/,'');}catch{return undefined;}};
export function decodeHit(raw) {
 let u;try{u=new URL(raw.url);}catch{return [];}
 const path=u.pathname,host=u.hostname;
 // Order matters: the fixture and a configured tagging server are named first, then
 // the table shared with the Kernel ladder, then local rules that table lacks.
 let vendor;
 if(host==='127.0.0.1'&&path.startsWith('/collect/'))vendor=path.split('/')[2];
 // A first-party collection route (…/g/collect or …/events carrying an event) is a tagging server even when
 // none is configured; Google's own collect hosts stay vendor destinations. A configured server always counts.
 else if(collectionShape(raw)&&!directGoogle(raw.url))vendor='sgtm';
 else if(onTaggingServer(u,raw.serverOrigin)||onTaggingServer(u,withPrefix(raw.serverOrigin,raw.serverPathPrefix)))vendor='sgtm';
 else vendor=vendorOf(u.href)?.id??localOnly(host,path);
 if(!['ga4','ads','floodlight','meta','tiktok','sgtm'].includes(vendor))return [];
 const body=raw.postData||'';
 const lines=body.trim().startsWith('{')?[body]:body.split('\n');
 return lines.map(line=>{
  let data=Object.fromEntries(u.searchParams);
  try { const j=JSON.parse(line);data={...data,...j,...j.properties}; }catch{data={...data,...Object.fromEntries(new URLSearchParams(line))};}
  // Floodlight uses semicolon path parameters.
  for(const p of path.split(';').slice(1)){const [k,v]=p.split('=');data[k]=v;}
  const normalized={};for(const [key,value] of Object.entries(data)){
   const k=key.replace(/^ep(n)?\./,'');if(fields.has(k))normalized[k]=value;
  }
  return {vendor,event:normalized.en||normalized.ev||normalized.event||normalized.event_name||normalized.label||normalized.cat||'unknown',params:normalized,status:raw.status??null,failed:!!raw.failed,step:raw.step,frame:raw.frame??'main'};
 });
}
export function safeEvent(value) {
 const out={};
 for(const k of ['event','analytics_storage','ad_storage','requiresConsent'])if(typeof value?.[k]==='string')out[k]=value[k].slice(0,120);
 if(value?.ecommerce){out.ecommerce={};for(const k of ['value','currency','transaction_id'])if(['string','number'].includes(typeof value.ecommerce[k]))out.ecommerce[k]=value.ecommerce[k];if(Array.isArray(value.ecommerce.items))out.ecommerce.items=value.ecommerce.items.map(item=>Object.fromEntries(Object.entries(item).filter(([k,v])=>['item_id','item_name','price','quantity'].includes(k)&&['string','number'].includes(typeof v))));}
 return out;
}
