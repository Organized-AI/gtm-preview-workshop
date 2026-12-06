export function validateJourney(config){
 if(!Array.isArray(config.actions)||config.actions.length>100)throw Error('Invalid action budget');
 if(!Number.isInteger(config.pageBudget)||config.pageBudget<1||config.pageBudget>20)throw Error('Invalid page budget');
 if(config.settleAfterMs!==undefined&&(!Number.isInteger(config.settleAfterMs)||config.settleAfterMs<0||config.settleAfterMs>30000))throw Error('Invalid settleAfterMs (0–30000)');
 for(const a of config.actions)if(a.type!=='click'||!a.id||!a.selector||/submit|payment|checkout|delete|remove|order/i.test(a.selector))throw Error('Only safe click actions supported');
}
export async function safeClick(page,action,origin){
 const locator=(action.frame?page.frameLocator(action.frame):page).locator(action.selector);
 const info=await locator.evaluate(el=>({tag:el.tagName,type:el.type,href:el.closest('a')?.href,text:el.textContent,form:!!el.form,target:el.closest('a')?.target,download:el.closest('a')?.hasAttribute('download')}));
 if(info.href&&new URL(info.href).origin!==origin)throw Error('Cross-origin navigation denied');
 if(info.download||info.target==='_blank')throw Error('Downloads and popup navigation denied');
 if(info.form&&((info.tag==='BUTTON'&&info.type!=='button')||(info.tag==='INPUT'&&['submit','image'].includes(info.type))))throw Error('Form submission denied');
 if(/pay|checkout|delete|remove|place.*order|buy now/i.test(info.text||'')||(new URL(origin).hostname!=='127.0.0.1'&&/purchase|order|submit/i.test(info.text||'')))throw Error('Unsafe action denied');
 await locator.click();
}
// shoot(stepId), when given, takes a screenshot after the page load and after each click.
export async function runJourney(page,config,tap,site,{shoot}={}){
 validateJourney(config);const origin=new URL(site).origin;let pages=1;
 await page.route('**/*',route=>{const request=route.request();if(request.isNavigationRequest()&&new URL(request.url()).origin!==origin)return route.abort('blockedbyclient');return route.fallback();});
 await page.addInitScript(()=>{addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();},true);HTMLFormElement.prototype.submit=function(){throw Error('Audit forbids form submission');};HTMLFormElement.prototype.requestSubmit=HTMLFormElement.prototype.submit;});
 tap.setStep('initial');await page.goto(site);tap.observations.navigation.push({method:'initial',path:new URL(site).pathname});
 await shoot?.('initial');
 for(const action of config.actions){
  tap.setStep(action.id);const before=page.url();await safeClick(page,action,origin);await page.waitForTimeout(150);
  if(new URL(page.url()).origin!==origin)throw Error('Origin escaped');
  if(page.url()!==before){pages++;tap.observations.navigation.push({method:'click',path:new URL(page.url()).pathname});if(pages>config.pageBudget)throw Error('Page budget exceeded');}
  tap.observations.steps.push({...action,completed:true});
  await shoot?.(action.id);
 }
 // GA4 and similar tags batch events and send them a few seconds later. Keep recording
 // (still under the last step's id) so requests from the last click are not missed.
 await page.waitForTimeout(config.settleAfterMs??5000);
 await tap.flush();return tap.observations;
}
