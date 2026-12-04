import {scriptContainers} from './custom-loader.mjs';
import {decodeHit,safeEvent} from './decoders.mjs';import {decodeLLM} from './llm-sse.mjs';
// Where a request came from: 'main', 'iframe' or 'service_worker'. Playwright's
// request.frame() throws for service-worker requests, which have no frame.
// Returns null for a browser extension's worker, whose traffic is not the site's.
export function frameOf(request){
 const worker=request.serviceWorker?.();
 if(worker)return /^chrome-extension:/.test(worker.url())?null:'service_worker';
 try{return request.frame().parentFrame()?'iframe':'main';}catch{return 'service_worker';}
}
export async function observe(context,{serverOrigin,serverPathPrefix}={}){
 const observations={version:1,events:[],hits:[],llm:[],console:[],messages:[],steps:[],navigation:[],loaderScripts:[],consent:{analytics_storage:'denied',ad_storage:'denied'}};
 let step='initial';const pending=new Set();const seen=new WeakSet();
 await context.exposeBinding('__gtmExploreStep',(_source,id)=>{step=String(id);observations.steps.push({id:step,type:'click',source:'exploration',completed:true});});
 await context.exposeBinding('__gtmObserve',({frame},kind,value)=>{
  const base={step,frame:frame.parentFrame()?'iframe':'main'};
  if(kind==='event'){const event=safeEvent(value);observations.events.push({...base,...event});for(const k of ['analytics_storage','ad_storage'])if(event[k])observations.consent[k]=event[k];}
  if(kind==='message')observations.messages.push({...base,payload:value});
 });
 await context.addInitScript(()=>{
  const emit=(k,v)=>{try{window.__gtmObserve(k,JSON.parse(JSON.stringify(v))).catch(()=>{});}catch{}};
  let layer=[];
  const tap=a=>{if(!Array.isArray(a))return a;for(const v of a)emit('event',v);const push=Array.prototype.push;a.push=function(...values){values.forEach(v=>emit('event',v));return push.apply(this,values);};return a;};
  layer=tap(layer);Object.defineProperty(window,'dataLayer',{configurable:true,get:()=>layer,set:v=>{if(v!==layer)layer=tap(v);}});
  addEventListener('message',e=>{
   // Keep normalized measurement messages only, never arbitrary page messages.
   const d=e.data;if(d&&d.type==='gtm-preview-fixture'&&e.origin===location.origin)emit('message',{type:d.type,event:d.event,tag:d.tag,fired:!!d.fired,liveOnly:!!d.liveOnly});
  });
 });
 // A failed handler is kept and rethrown by flush(), so it fails the run that caused it
 // instead of surfacing later as an unhandled rejection.
 const failures=[];function track(promise){const settled=promise.catch(error=>{failures.push(error);}).finally(()=>pending.delete(settled));pending.add(settled);}
 context.on('response',response=>{if(response.request().resourceType()==='script')track((async()=>{try{const containers=scriptContainers(await response.text());if(containers.length)observations.loaderScripts.push({containers,source:'script-response'});}catch{}})());const req=response.request(),action=req.__gtmStep||step;const frame=frameOf(req);if(!frame)return;track((async()=>{observations.hits.push(...decodeHit({url:req.url(),postData:req.postData(),status:response.status(),step:action,serverOrigin,serverPathPrefix,frame}));
  // Streamed LLM responses: the body is read once the stream closes, then reduced to counts.
  const contentType=response.headers()['content-type'];if(/text\/event-stream/i.test(contentType||'')){let body='';try{body=await response.text();}catch{}const llm=decodeLLM({url:req.url(),postData:req.postData(),contentType,body,status:response.status(),step:action,frame});if(llm)observations.llm.push(llm);}
 })());});
 context.on('request',request=>{request.__gtmStep=step;});
 context.on('requestfailed',request=>{observations.hits.push(...decodeHit({url:request.url(),postData:request.postData(),failed:true,step:request.__gtmStep||step,serverOrigin,serverPathPrefix}));});
 const attach=page=>{if(seen.has(page))return;seen.add(page);page.on('console',message=>{if(message.type()==='error')observations.console.push({step,type:'error',message:message.text().replace(/https?:\/\/\S+/g,'[url]').slice(0,200)});});page.on('pageerror',()=>observations.console.push({step,type:'error',message:'Uncaught page error'}));};
 context.on('page',attach);context.pages().forEach(attach);
 return {observations,setStep(id){step=id;},async flush(){await Promise.all([...pending]);if(failures.length)throw failures.shift();}};
}
