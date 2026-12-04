export function taggingTarget(origin,pathPrefix=''){
 const u=new URL(origin);if(!['https:','http:'].includes(u.protocol))throw Error('HTTP tagging target required');
 const prefix=(pathPrefix||u.pathname).replace(/\/+$/,'');
 if(prefix&&!prefix.startsWith('/')||/[? #*]/.test(prefix))throw Error('Invalid tagging path prefix');
 return {origin:u.origin,pathPrefix:prefix==='/'?'':prefix};
}
export function matchesTarget(url,target){try{const u=new URL(url);return u.origin===target.origin&&(!target.pathPrefix||u.pathname===target.pathPrefix||u.pathname.startsWith(target.pathPrefix+'/'));}catch{return false;}}
export function targetUrl(target,path=''){return target.origin+target.pathPrefix+(path?(path.startsWith('/')?path:'/'+path):'');}
export function collectionShape(raw){
 try{const u=new URL(raw.url),p=new URLSearchParams(raw.postData||'');let json={};try{json=JSON.parse(raw.postData||'{}');}catch{}const event=u.searchParams.get('en')||p.get('en')||json.event_name;
 const match=u.pathname.match(/^(.*)\/(?:g\/collect|events)$/);return match&&event?{origin:u.origin,pathPrefix:match[1]}:null;
 }catch{return null;}
}
// Google-owned collect routes are vendor destinations. Detection remains based
// on the collect protocol/path, with this exclusion for known direct vendors.
export function directGoogle(url){return /(^|\.)(google-analytics\.com|analytics\.google\.com)$/.test(new URL(url).hostname);}
export function detectServerTargets(requests){return [...new Map(requests.flatMap(r=>{const t=collectionShape(r);return t&&!directGoogle(r.url)?[[JSON.stringify(t),t]]:[];})).values()];}
