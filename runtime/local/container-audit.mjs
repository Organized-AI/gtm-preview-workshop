// Container audit: after Preview, propose workspace changes for things that are unused, cannot work,
// or duplicate each other. Pure: reads the drafts (and optional verification results), proposes only.
// Nothing here edits a workspace. Each proposal lists exact components with their fingerprints so a
// later, explicitly approved apply step can refuse if anything changed.
import {isPlaceholder} from './component-suite.mjs';

const BUILTIN_REFS=new Set(['_event','Event','Event Name','Client Name']);
const refsOf=entity=>{const out=new Set();for(const m of JSON.stringify(entity).matchAll(/\{\{([^{}]+)\}\}/g))out.add(m[1]);return out;};
const param=(c,key)=>(c.parameter||[]).find(p=>p.key===key)?.value;
const ID={tag:'tagId',trigger:'triggerId',variable:'variableId',client:'clientId',folder:'folderId'};
const ref=(lane,kind,c)=>({lane,kind,id:c[ID[kind]]??c.name,name:c.name,fingerprint:c.fingerprint});
const eventOf=trigger=>{const c=(trigger.customEventFilter||[]).find(c=>c.type==='equals'&&c.parameter?.[0]?.value==='{{_event}}');return trigger.type==='customEvent'&&c?c.parameter[1].value:null;};

// Variables reachable from the given root entities, following variable-to-variable references.
function usedVariables(roots,variables){
  const byName=new Map(variables.map(v=>[v.name,v]));const used=new Set();
  const visit=name=>{if(used.has(name)||!byName.has(name))return;used.add(name);refsOf(byName.get(name)).forEach(visit);};
  for(const r of roots)refsOf(r).forEach(visit);
  return used;
}

export function auditContainers(drafts,{verification,siteEmits,decisions}={}){
  const proposals=[];
  const add=p=>proposals.push({...p,id:`${p.lane}-${p.key}`,count:p.components.length});
  const statusOf=new Map((verification?.components||[]).map(c=>[`${c.lane}:${c.kind}:${c.id}`,c]));
  const webSends=new Set();   // event names the web container would still send to the server after cleanup

  for(const lane of ['web','server']){
    const d=drafts[lane];if(!d)continue;
    const tags=d.tag||[],triggers=d.trigger||[],variables=d.variable||[],clients=d.client||[];
    const others=[...(d.gtagConfig||[]),...(d.transformation||[]),...(d.zone||[])];
    const triggerUse=id=>tags.filter(t=>(t.firingTriggerId||[]).includes(id)||(t.blockingTriggerId||[]).includes(id));

    // 1. Events nothing produces: the site does not emit them (web) or the web container would not send them (server).
    const dead=triggers.filter(t=>{const e=eventOf(t);if(!e)return false;return lane==='web'?siteEmits?.[e]===false:siteEmits&&!webSends.has(e)&&drafts.web;});
    const deadIds=new Set(dead.map(t=>t.triggerId));
    const deadTags=tags.filter(t=>(t.firingTriggerId||[]).length&&(t.firingTriggerId||[]).every(id=>deadIds.has(id)));
    if(lane==='web')for(const t of tags.filter(t=>!deadTags.includes(t)&&!t.paused)){const e=param(t,'eventName')||param(t,'event_name_standard');if(e&&!/\{\{/.test(e))webSends.add(e);}
    const keptTags=tags.filter(t=>!deadTags.includes(t));
    const usedAll=usedVariables([...tags,...triggers,...clients,...others],variables);
    const usedKept=usedVariables([...keptTags,...triggers.filter(t=>!deadIds.has(t.triggerId)),...clients,...others],variables);
    const orphaned=variables.filter(v=>usedAll.has(v.name)&&!usedKept.has(v.name));
    if(dead.length)add({lane,key:'unemitted-events',action:'review',confidence:'medium',
      title:lane==='web'?`${dead.length} triggers listen for events this site does not emit`:`${dead.length} server triggers wait for events the web container would no longer send`,
      reason:lane==='web'?`None of these event names appear in the page or its scripts: ${dead.map(eventOf).join(', ')}. Their ${deadTags.length} tags can never fire here, and ${orphaned.length} variables exist only for them.`
        :`These depend on web events proposed for removal: ${[...new Set(dead.map(eventOf))].join(', ')}. ${deadTags.length} tags and ${orphaned.length} variables exist only for them.`,
      ...(lane==='server'?{requires:['web-unemitted-events']}:{}),
      caveat:'Only the start page and its scripts were inspected. If a checkout or shop on another page emits these events, keep them.',
      components:[...deadTags.map(t=>ref(lane,'tag',t)),...dead.map(t=>ref(lane,'trigger',t)),...orphaned.map(v=>ref(lane,'variable',v))]});
    const covered=new Set([...deadTags.map(t=>'tag:'+t.tagId),...dead.map(t=>'trigger:'+t.triggerId),...orphaned.map(v=>'variable:'+v.variableId)]);

    // 2. Unused variables: nothing references them, directly or through another variable.
    const unusedVars=variables.filter(v=>!usedAll.has(v.name));
    if(unusedVars.length)add({lane,key:'unused-variables',action:'delete',confidence:'high',title:`${unusedVars.length} variables are not used by anything`,
      reason:'No tag, trigger, client or other variable references them.',components:unusedVars.map(v=>ref(lane,'variable',v))});

    // 3. Triggers no tag uses.
    const unusedTriggers=triggers.filter(t=>!triggerUse(t.triggerId).length);
    if(unusedTriggers.length)add({lane,key:'unused-triggers',action:'delete',confidence:'high',title:`${unusedTriggers.length} triggers are not attached to any tag`,
      reason:'No tag fires on or is blocked by them.',components:unusedTriggers.map(t=>ref(lane,'trigger',t))});

    // 4. Tags that cannot fire: no firing trigger, or paused.
    const inert=tags.filter(t=>!(t.firingTriggerId||[]).length||t.paused);
    if(inert.length)add({lane,key:'inert-tags',action:'review',confidence:'medium',title:`${inert.length} tags cannot fire (paused or no trigger)`,
      reason:'They have no firing trigger or are paused. Delete them if they are not being kept on purpose.',components:inert.map(t=>ref(lane,'tag',t))});

    // 5. Placeholder configuration: the real value was never entered.
    const placeholders=variables.filter(v=>v.type==='c'&&isPlaceholder(param(v,'value')));
    if(placeholders.length){
      const names=new Set(placeholders.map(v=>v.name));
      const dependents=tags.filter(t=>!t.paused&&!covered.has('tag:'+t.tagId)&&[...usedVariables([t],variables)].some(n=>names.has(n)));
      add({lane,key:'placeholders',action:'configure',confidence:'high',title:`${placeholders.length} constants still hold template placeholders`,
        reason:'Enter the real vendor IDs and tokens, or remove the vendor entirely. Until then nothing that uses them can reach a real account.',components:placeholders.map(v=>ref(lane,'variable',v))});
      if(dependents.length)add({lane,key:'pause-unconfigured',action:'pause',confidence:'medium',title:`${dependents.length} tags fire with placeholder IDs on every matching event`,
        reason:'They send requests that vendors reject (or that carry a placeholder account). Pause them until the constants are configured.',components:dependents.map(t=>ref(lane,'tag',t))});
    }

    // 6. Two Google tags for the same destination ID (the page_view then leaves twice).
    const resolve=v=>{const m=/^\{\{(.+)\}\}$/.exec(v||'');return m?param(variables.find(x=>x.name===m[1])||{},'value'):v;};
    const byDest=new Map();
    for(const t of tags.filter(t=>['googtag','dest_ga','gaawc'].includes(t.type)&&!t.paused)){const dest=resolve(param(t,'tagId')||param(t,'destinationId')||param(t,'measurementId'));if(dest)byDest.set(dest,[...(byDest.get(dest)||[]),t]);}
    for(const [dest,list] of byDest)if(list.length>1)add({lane,key:`duplicate-google-tag-${dest}`,action:'review',confidence:'medium',title:`${list.length} Google tags load the same destination ${dest}`,
      reason:`Keep one. ${verification?.findings?.some(f=>f.id==='duplicate-ga4-route')?'Preview confirmed the effect: the same GA4 event left the browser twice, once directly to Google and once through the server container.':'Two configurations for one destination usually send events twice.'}`,
      caveat:'Not a low-risk change. On organizedai.vip, pausing the direct Google tag removed the _dbg=1 debug flag from every GA4 hit in Preview. After changing either tag, check the dry run\'s debug-traffic result before any live run.',
      components:list.map(t=>ref(lane,'tag',t))});

    // 7. Housekeeping: enabled built-ins nobody reads, empty folders.
    const everything=[...tags,...triggers,...variables,...clients,...others];
    const allRefs=new Set(everything.flatMap(e=>[...refsOf(e)]));
    const idleBuiltins=(d.builtInVariable||[]).filter(b=>!allRefs.has(b.name)&&!BUILTIN_REFS.has(b.name));
    if(idleBuiltins.length)add({lane,key:'unused-builtins',action:'review',confidence:'low',title:`${idleBuiltins.length} enabled built-in variables are not referenced`,
      reason:'Harmless, but they clutter Preview. Disable them if nothing external relies on them.',components:idleBuiltins.map(b=>({lane,kind:'builtInVariable',id:b.name,name:b.name,type:b.type}))});
    const emptyFolders=(d.folder||[]).filter(f=>!everything.some(e=>e.parentFolderId===f.folderId));
    if(emptyFolders.length)add({lane,key:'empty-folders',action:'delete',confidence:'high',title:`${emptyFolders.length} folders are empty`,reason:'No component is filed in them.',components:emptyFolders.map(f=>ref(lane,'folder',f))});

    // 8. What verification itself flagged.
    const failed=[...statusOf.values()].filter(c=>c.lane===lane&&c.status==='FAILED');
    if(failed.length)add({lane,key:'failed-verification',action:'review',confidence:'high',title:`${failed.length} component${failed.length===1?'':'s'} failed verification`,
      reason:failed.slice(0,3).map(c=>`${c.name}: ${c.reason}`).join(' '),components:failed.map(c=>({lane,kind:c.kind,id:c.id,name:c.name}))});
    const blind=[...statusOf.values()].filter(c=>c.lane===lane&&c.status==='NOT OBSERVABLE IN PREVIEW');
    if(blind.length)add({lane,key:'not-observable',action:'review',confidence:'low',title:`${blind.length} component${blind.length===1?'':'s'} could not be verified in Preview`,
      reason:blind.slice(0,3).map(c=>`${c.name}: ${c.reason}`).join(' '),components:blind.map(c=>({lane,kind:c.kind,id:c.id,name:c.name}))});
  }

  const order={delete:0,pause:1,configure:2,review:3};
  applyDecisions({proposals},decisions);
  proposals.sort((a,b)=>!!a.kept-!!b.kept||order[a.action]-order[b.action]||b.count-a.count);
  const open=proposals.filter(p=>!p.kept);
  const touched=new Set(open.flatMap(p=>p.components.map(c=>`${c.lane}:${c.kind}:${c.id}`)));
  return {proposals,summary:{proposals:open.length,kept:proposals.length-open.length,componentsTouched:touched.size,byAction:Object.fromEntries(Object.keys(order).map(a=>[a,open.filter(p=>p.action===a).length]))}};
}

// The owner's recorded decisions for one site: {"<proposal id>":{decision:"keep",reason,date}}.
// A kept proposal is still listed (the finding is still true) but is never applied and is not counted as open.
export function applyDecisions(audit,decisions){
  for(const p of audit.proposals||[]){const d=decisions?.[p.id];if(d?.decision==='keep')p.kept={reason:d.reason||'Kept on purpose.',date:d.date};else delete p.kept;}
  return audit;
}
export const hostOf=site=>{try{return new URL(/^https?:/.test(site)?site:'https://'+site).hostname.replace(/^www\./,'');}catch{return String(site);}};
export async function loadDecisions(site,file=new URL('../../CONFIG/audit-decisions.json',import.meta.url)){
  const {readFile}=await import('node:fs/promises');
  try{return JSON.parse(await readFile(file,'utf8'))[hostOf(site)]||{};}catch(e){if(e.code==='ENOENT')return {};throw e;}
}

// Which custom-event names does the site's own code mention? sources: page HTML and script bodies (never stored).
export function emittedEvents(drafts,sources){
  if(!sources)return undefined;
  const out={};
  for(const t of drafts.web?.trigger||[]){const e=eventOf(t);if(e)out[e]=sources.includes(e);}
  return out;
}
