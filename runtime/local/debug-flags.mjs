// Is a Preview hit marked as debug/test traffic for the vendor that receives it?
// Only markers the vendor itself honours count. "gtm_debug" inside a page URL is not one: it is just
// the address of the previewed page, and vendors treat the hit as ordinary traffic.
import {references,isPlaceholder} from './component-suite.mjs';

const RULES=[
  {vendor:'GA4',match:(h,p)=>/\/g\/collect$/.test(p)||/google-analytics\.com$|analytics\.google\.com$/.test(h),
    marker:q=>/(^|&)_dbg=1(&|$)/.test(q)||/(^|&)ep\.debug_mode=/.test(q)?'_dbg=1 (GA4 debug mode)':null,
    note:'Shows in DebugView. Still counted in reports unless the property has an active Developer traffic data filter.'},
  {vendor:'Meta',match:h=>/(^|\.)facebook\.(com|net)$/.test(h),marker:q=>/test_event_code=/.test(q)?'test_event_code':null,
    note:'Only a test_event_code keeps events out of production; none is configured.'},
  {vendor:'LinkedIn',match:h=>/(^|\.)linkedin\.com$/.test(h),marker:()=>null,account:(q,p)=>p==='/collect'?new URLSearchParams(q).get('pid'):undefined,note:'LinkedIn has no debug or test flag for Insight Tag or Conversions API hits.'},
  {vendor:'OpenAI',match:h=>/openai\.com$/.test(h),marker:q=>/validate_?only=(1|true)/i.test(q)?'validate only':null,note:'Only validate-only requests are kept out of production; the tags set validateOnly=false.'},
  {vendor:'Google (ccm)',match:(h,p)=>/(^|\.)google\.com$/.test(h)&&/^\/ccm\//.test(p),marker:()=>null,note:'Google measurement request sent alongside GA4 by the server GA4 tag; it carries no debug flag.'},
  {vendor:'Google Ads',match:(h,p)=>/doubleclick\.net$|googleadservices\.com$/.test(h)||(/(^|\.)google\.com$/.test(h)&&/\/(ccm|rmkt|pagead)\//.test(p)),marker:()=>null,note:'Google Ads conversion and remarketing hits carry no debug flag.'},
];

// h: host, p: path, q: query string and/or body text (never stored).
export const NOT_A_HIT=['script','stylesheet','font','document','manifest'];
export function classifyHit({host,path='',query='',resourceType}){
  if(NOT_A_HIT.includes(resourceType)||/\.(js|css|json)$/.test(path))return null;   // downloads of vendor code, not hits
  const rule=RULES.find(r=>r.match(host,path));
  if(!rule)return null;
  const marker=rule.marker(query);
  // A hit that names no account (e.g. LinkedIn /collect without pid) reaches no one's data.
  const account=rule.account?.(query.split('&&')[0],path);
  return {vendor:rule.vendor,flagged:!!marker,marker,note:rule.note,...(account===null||account===''?{noAccount:true}:{})};
}

// Preflight on the drafts: which vendor tags would send preview hits that are not flagged,
// and whether they point at a real account (configured IDs) or at template placeholders.
const VENDOR_OF=[
  [/Facebook|Meta/i,'Meta'],[/LinkedIn/i,'LinkedIn'],[/OpenAI/i,'OpenAI'],
  [/^sgtmads|^awct|^sp$|^gclidw|Google Ads/i,'Google Ads'],
];
export function unflaggedVendorTags(drafts){
  const out=[];
  for(const lane of ['web','server']){
    const d=drafts[lane];if(!d)continue;
    const templates=new Map((d.customTemplate||[]).map(t=>[`cvt_${d.containerId}_${t.templateId}`,t.name]));
    const byName=new Map((d.variable||[]).map(v=>[v.name,v]));
    for(const tag of d.tag||[]){
      if(tag.paused)continue;
      const label=templates.get(tag.type)||tag.type;
      const vendor=VENDOR_OF.find(([re])=>re.test(label)||re.test(tag.name))?.[1];
      if(!vendor)continue;
      const seen=new Set(),constants=[];
      const visit=n=>{if(seen.has(n))return;seen.add(n);const v=byName.get(n);if(!v)return;if(v.type==='c')constants.push(v);references(v).forEach(visit);};
      references(tag).forEach(visit);
      const placeholder=constants.some(v=>isPlaceholder(v.parameter?.find(p=>p.key==='value')?.value));
      const testMode=(tag.parameter||[]).some(p=>/^(testId|testEventCode|test_event_code)$/i.test(p.key)&&p.value&&!isPlaceholder(p.value))||(tag.parameter||[]).some(p=>p.key==='validateOnly'&&p.value==='true');
      // No referenced constant means no account ID of its own (cookie-only tags such as Conversion Linker).
      out.push({lane,tag:tag.name,vendor,destination:!constants.length?'none':placeholder?'placeholder':'configured',testMode});
    }
    // Observed in server Preview: when server-side Google tags fire, Google ccm/collect requests leave with no
    // debug flag and no placeholder, whatever the tags' own IDs are. Which tag emits them is not shown.
    const google=(d.tag||[]).filter(t=>!t.paused&&/^(sgtmgaaw|sgtmads)/.test(t.type));
    if(lane==='server'&&google.length)out.push({lane,tag:google.map(t=>t.name).join(', '),vendor:'Google (ccm)',destination:'configured',testMode:false});
  }
  return out;
}

// Command-line keys for --allow-unflagged=<key,...>.
export const VENDOR_KEYS={'Meta':'meta','LinkedIn':'linkedin','OpenAI':'openai','Google Ads':'google-ads','Google (ccm)':'google-ccm'};
export const parseAllow=v=>String(v===true?'':v||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
export const isAllowed=(vendor,allow)=>allow.includes(VENDOR_KEYS[vendor]||vendor.toLowerCase());

// Fail-closed policy: Preview runs only when nothing would send unflagged hits to a real account,
// unless the user names each such vendor with --allow-unflagged.
export function gateUnflagged(entries,allow=[]){
  const live=entries.filter(e=>!e.testMode&&e.destination==='configured');
  return {live,blocked:live.filter(e=>!isAllowed(e.vendor,allow)),allowed:live.filter(e=>isAllowed(e.vendor,allow))};
}

// Browser side of the policy: abort any vendor hit that is not debug-flagged, unless that vendor is allowed.
export function shouldBlockBrowserHit(hit,allow=[]){
  const c=classifyHit(hit);
  return !!c&&!c.flagged&&!isAllowed(c.vendor,allow);
}
