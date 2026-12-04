// Container identity comes from execution state or script content; file names
// and query parameters alone do not establish a container identity.
export function scriptContainers(body){return [...new Set(String(body).match(/\bGTM-[A-Z0-9]+\b/g)||[])];}
export async function detectWebContainers(page){return page.evaluate(()=>Object.keys(window.google_tag_manager||{}).filter(k=>/^GTM-[A-Z0-9]+$/.test(k)));}
export async function installCustomLoaderRewrite(page,{id,auth,preview}={}){
 let recognized=0;
 const handler=async route=>{
  const request=route.request(),url=new URL(request.url());
  if(request.resourceType()!=='script'||url.hostname==='www.googletagmanager.com'&&url.pathname==='/gtm.js')return route.fallback();
  const original=await route.fetch();
  const size=Number(original.headers()['content-length']||0);if(size>2097152)return route.fulfill({response:original});
  const body=await original.text();if(!scriptContainers(body).includes(id)||!body.includes('google_tag_manager'))return route.fulfill({response:original});
  recognized++;url.searchParams.set('gtm_auth',auth);url.searchParams.set('gtm_preview',preview);url.searchParams.set('gtm_cookies_win','x');
  const response=await route.fetch({url:url.href});return route.fulfill({response});
 };
 await page.route('**/*',handler);return {get recognized(){return recognized;},async close(){await page.unroute('**/*',handler);}};
}
export function customLoaderApplicability({googleMatched,customMatched}){return googleMatched||customMatched?{status:'APPLICABLE'}:{status:'SKIPPED',reason:'L1 not applicable: custom loader URL not recognised'};}
