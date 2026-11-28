// This is an allowlisted adapter, not a claim that Google's private wire protocol is stable.
export function parseTagAssistant(payload){
 if(!payload||typeof payload!=='object')return [];
 if(payload.type==='gtm-preview-fixture'&&payload.event==='tag'&&typeof payload.tag==='string')return [{tag:payload.tag,fired:!!payload.fired,liveOnly:!!payload.liveOnly,source:'fixture-postMessage'}];
 if(payload.type==='tag-assistant-export'&&Array.isArray(payload.tags))return payload.tags.flatMap(t=>typeof t.name==='string'&&['fired','not_fired','live_only'].includes(t.status)?[{tag:t.name,fired:t.status==='fired',liveOnly:t.status==='live_only',source:'normalized-export'}]:[]);
 return [];
}
export function parsePanelSnapshot(text){
 const rows=[];let fired=null;
 for(const line of text.split('\n')){
  if(/Tags Not Fired/.test(line)){fired=false;continue;}if(/Tags Fired/.test(line)){fired=true;continue;}
  const match=line.match(/(?:button|listitem)\s+"([^"\n]+)"/);if(fired!==null&&match)rows.push({tag:match[1],fired,liveOnly:false,source:'accessibility-snapshot'});
 }
 return rows;
}
export function joinTags(observations){return observations.messages.flatMap(m=>parseTagAssistant(m.payload).map(t=>({...t,step:m.step,network:observations.hits.filter(h=>h.step===m.step&&h.event===t.tag).map(h=>({vendor:h.vendor,status:h.status}))})));}
export async function panelFallback(client,pageId){const result=await client.callTool({name:'take_snapshot',arguments:{pageId}});return parsePanelSnapshot(result.content.filter(c=>c.type==='text').map(c=>c.text).join('\n'));}
