import http from 'node:http';
import {pathToFileURL} from 'node:url';
export const manifest = [
 {id:'missing-event',step:'missing',kind:'expected_event_missing',event:'generate_lead'},
 {id:'missing-params',step:'purchase',kind:'parameters_missing',event:'purchase'},
 {id:'duplicate',step:'duplicate',kind:'duplicate_hits',event:'add_to_cart'},
 {id:'consent',step:'consent',kind:'blocked_by_consent',event:'remarketing'},
 {id:'failed',step:'failed',kind:'request_failed',event:'signup'},
 {id:'console',step:'error',kind:'page_error'},
 {id:'fired-empty',step:'fired',kind:'tag_fired_nothing_sent',event:'empty_tag'},
 {id:'live-only',step:'live',kind:'unobservable',event:'live_tag'}
];
export async function startFixture(port=4173) {
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/manifest.json'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(manifest));}
  if(req.url.startsWith('/collect/')) {res.statusCode=req.url.includes('fail=1')?503:204;return res.end();}
  res.setHeader('Content-Type','text/html');
  const frame=req.url==='/frame';
  res.end(`<!doctype html><html><head><title>GTM QA Fixture</title></head><body><h1>${frame?'Embedded fixture':'GTM QA Fixture'}</h1>
  ${frame?'<button data-action="frame">Frame event</button>':`<nav><a href="/products">Products</a> <a href="/contact">Contact</a> <a href="/spa" data-spa>SPA route</a></nav>
  <aside id="consent">Analytics denied <button data-action="allow">Allow analytics</button></aside>
  <form><label>Fixture name <input name="name"></label><button type="button" data-action="missing">Send fixture lead</button></form>
  ${['purchase','duplicate','consent','failed','error','fired','live','vendors'].map(a=>`<button data-action="${a}">${a}</button>`).join('')}
  <iframe title="Fixture frame" src="/frame"></iframe>`}
  <script>
  window.dataLayer=window.dataLayer||[];
  dataLayer.push({event:'page_view',page:location.pathname});
  const hit=(vendor,event,params={})=>fetch('/collect/'+vendor+'?'+new URLSearchParams({en:event,...params}));
  hit('ga4','page_view');
  const ta=(tag,fired=true,liveOnly=false)=>window.postMessage({type:'gtm-preview-fixture',event:'tag',tag,fired,liveOnly},location.origin);
  document.addEventListener('click',e=>{
   const link=e.target.closest('[data-spa]');if(link){e.preventDefault();history.pushState({},'',link.href);dataLayer.push({event:'spa_view'});hit('ga4','spa_view');}
   const a=e.target.closest('[data-action]')?.dataset.action;if(!a)return;
   if(a==='allow'){dataLayer.push({event:'consent_update',analytics_storage:'granted',ad_storage:'denied'});return;}
   if(a==='missing')return;
   if(a==='purchase'){dataLayer.push({event:'purchase',ecommerce:{value:29}});hit('ga4','purchase',{value:29});}
   if(a==='duplicate'){dataLayer.push({event:'add_to_cart'});hit('ga4','add_to_cart',{item_id:'sku1'});hit('ga4','add_to_cart',{item_id:'sku1'});}
   if(a==='consent'){dataLayer.push({event:'remarketing',requiresConsent:'ad_storage'});ta('remarketing',false);}
   if(a==='failed'){dataLayer.push({event:'signup'});hit('ga4','signup',{fail:1});}
   if(a==='error')console.error('Fixture seeded page error');
   if(a==='fired')ta('empty_tag');
   if(a==='live')ta('live_tag',false,true);
   if(a==='frame'){dataLayer.push({event:'frame_event'});hit('sgtm','frame_event');}
   if(a==='vendors')for(const vendor of ['ga4','ads','floodlight','meta','tiktok','sgtm'])hit(vendor,'vendor_probe',{value:1,currency:'USD'});
  });
  dataLayer.push({event:'consent_default',analytics_storage:'denied',ad_storage:'denied'});
  </script></body></html>`);
 });
 await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));return server;
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){await startFixture();console.log('Fixture listening on 127.0.0.1:4173');}
