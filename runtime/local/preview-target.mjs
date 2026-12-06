// Pure target resolution for "run preview mode on <site>": which web container the page loads,
// which server container serves its tagging URL, and which workspace to preview. No network here.

export const GTM_ID=/\bGTM-[A-Z0-9]{4,12}\b/g;

export function gtmIdsFrom(...sources){
  const ids=new Set();
  for(const s of sources.flat())for(const m of String(s??'').matchAll(GTM_ID))ids.add(m[0]);
  return [...ids];
}

// A script whose body defines google_tag_manager for one of the page's containers is its loader.
// Standard sites load googletagmanager.com/gtm.js; custom loaders (Stape and similar) hide the ID in the URL.
export function loaderFrom(scripts,publicId){
  const hit=scripts.find(s=>s.ids?.includes(publicId));
  if(!hit)return null;
  const u=new URL(hit.url);
  return {url:u.origin+u.pathname,pattern:u.origin+u.pathname+'*',custom:!/(^|\.)googletagmanager\.com$/.test(u.hostname)};
}

export const normalizeUrl=u=>{try{const x=new URL(u);return (x.origin+x.pathname).replace(/\/+$/,'').toLowerCase();}catch{return null;}};
const registrable=host=>host.split('.').slice(-2).join('.');

// Every absolute URL a draft mentions (constants, tag and config parameters).
export function draftUrls(version){
  const out=new Set();
  const walk=p=>{if(!p)return;if(typeof p.value==='string'&&/^https?:\/\//.test(p.value)){const n=normalizeUrl(p.value);if(n)out.add(n);}(p.list||[]).forEach(walk);(p.map||[]).forEach(walk);};
  for(const kind of ['tag','variable','gtagConfig','trigger'])for(const c of version?.[kind]||[])(c.parameter||[]).forEach(walk);
  return [...out];
}

// Rank server containers: the web draft names its tagging URL (best), the tagging URL is on the
// site's own host, or on the same registrable domain. Ties are returned, never guessed.
export function pickServerContainer(containers,{webDraftUrls=[],siteHost}){
  const scored=containers.filter(c=>c.usageContext?.includes('server')).map(c=>{
    const urls=(c.taggingServerUrls||[]).map(normalizeUrl).filter(Boolean);
    let score=0,why='no tagging server URL matches the site';
    for(const u of urls){
      const host=new URL(u).hostname;
      if(webDraftUrls.some(d=>d===u||d.startsWith(u+'/'))&&score<3){score=3;why=`web draft sends to ${u}`;}
      else if(host===siteHost&&score<2){score=2;why=`tagging URL ${u} is on the site host`;}
      else if(registrable(host)===registrable(siteHost)&&score<1){score=1;why=`tagging URL ${u} shares the site's domain`;}
    }
    return {container:c,score,why,url:urls[0]||null};
  }).filter(s=>s.score>0).sort((a,b)=>b.score-a.score);
  if(!scored.length)return {match:null,reason:'No server container in this account has a tagging server URL that matches the site or the web draft.'};
  const best=scored.filter(s=>s.score===scored[0].score);
  if(best.length>1)return {match:null,ambiguous:best.map(s=>s.container.publicId),reason:`Several server containers match equally (${best.map(s=>s.container.publicId).join(', ')}); pass --server.`};
  const m=best[0];
  const preferred=(m.container.taggingServerUrls||[]).map(normalizeUrl).find(u=>webDraftUrls.some(d=>d===u||d.startsWith(u+'/')))||m.url;
  return {match:m.container,url:preferred,reason:m.why};
}

// Workspace to preview: an explicit id or name, the only one, else the most recently changed
// (a workspace fingerprint is the time of its last change).
export function pickWorkspace(workspaces,wanted){
  if(!workspaces?.length)return {workspace:null,reason:'Container has no workspaces.'};
  if(wanted){
    const w=workspaces.find(w=>w.workspaceId===String(wanted)||w.name===wanted);
    return w?{workspace:w,reason:'chosen with a flag'}:{workspace:null,reason:`Workspace "${wanted}" not found.`};
  }
  if(workspaces.length===1)return {workspace:workspaces[0],reason:'only workspace'};
  const w=[...workspaces].sort((a,b)=>Number(b.fingerprint)-Number(a.fingerprint))[0];
  return {workspace:w,reason:`most recently changed of ${workspaces.length} workspaces`};
}

// Same-origin links a visitor could follow without leaving the site, submitting, buying or signing in.
export const RISKY_LINK=/log.?out|sign.?(out|in|up)|login|register|account|cart|basket|checkout|pay|order|book|delete|remove|unsubscribe|download/i;
export function pickJourneyLinks(links,{origin,start,max=6}){
  const seen=new Set([start]);const out=[];
  for(const l of [...links].sort((a,b)=>Number(!!b.nav)-Number(!!a.nav))){
    let u;try{u=new URL(l.href,start);}catch{continue;}
    if(u.origin!==origin||l.blank||l.download)continue;
    if(RISKY_LINK.test(`${l.text} ${u.pathname}`))continue;
    const key=u.pathname+u.hash;
    if(seen.has(key)||seen.has(u.href))continue;
    seen.add(key);out.push({...l,key});
    if(out.length>=max)break;
  }
  return out;
}

export const maskEmail=e=>{if(!e||!e.includes('@'))return e||null;const [u,d]=e.split('@');return `${u[0]}***@${d}`;};
