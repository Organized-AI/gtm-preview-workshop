// Readers for the Tag Assistant (web) and server-side Preview UIs. Both share GTM's debug markup.
export const tab=async(page,name)=>{await page.getByText(name,{exact:true}).filter({visible:true}).first().click();await page.waitForTimeout(350);};

// Every event in the left-hand list: global index (higher is newer), title, and the request it came from.
export const rows=page=>page.evaluate(()=>[...document.querySelectorAll('.message-list__group')].flatMap(g=>{const request=g.querySelector('.wd-debug-message-title')?.getAttribute('title')||'';return [...g.querySelectorAll('.message-list__row--indented')].map(r=>({index:Number(r.querySelector('.message-list__index')?.textContent),title:r.querySelector('.message-list__title span')?.getAttribute('title')||'',request}));}));

export const select=async(page,index)=>{await page.locator('.message-list__row--indented').filter({has:page.locator('.message-list__index',{hasText:new RegExp(`^\\s*${index}\\s*$`)})}).first().click();await page.waitForTimeout(350);};

export async function readTags(page,{showNotFired=true}={}){
  await tab(page,'Tags');
  if(showNotFired){
    const toggle=page.locator('.tags-not-fired-toggle-btn').filter({visible:true,hasText:'Show'});
    if(await toggle.count()){await toggle.first().click();await page.waitForTimeout(250);}
  }
  return page.evaluate(()=>{const visible=e=>e.getClientRects().length>0;const card=e=>{const sub=(e.querySelector('.gtm-debug-card__subtitle')?.innerText||'').replace(/\s+/g,' ').trim();const [typeLabel,status]=sub.split(/\s+-\s+(?=[A-Z][a-z ]+$)/);return {name:e.querySelector('.gtm-debug-card__title')?.textContent.trim(),typeLabel:typeLabel?.trim(),status:status?.trim()};};
    return {fired:[...document.querySelectorAll('.tags-tab__fired-tags .tags-tab__tag')].filter(visible).map(card),notFired:[...document.querySelectorAll('.tags-tab__blocked-tags .tags-tab__tag')].filter(visible).map(e=>card(e).name)};});
}

// Server Preview "Request" tab: claiming client and outgoing requests with their response status.
export async function readServerRequest(page){
  await tab(page,'Request');
  return page.evaluate(()=>{const visible=e=>e.getClientRects().length>0;const chip=[...document.querySelectorAll('gta-client-chip')].find(visible);
    const section=name=>{const h=[...document.querySelectorAll('.gtm-debug-pane-header')].filter(visible).find(h=>h.textContent.trim().startsWith(name));return h?[...h.parentElement.querySelectorAll('.http-message__title,.http-url__title')].map(t=>({url:t.textContent.trim(),status:Number(((t.closest('.gtm-debug-card')?.querySelector('.http-message__details')?.textContent||'').match(/([1-5]\d\d)\s*$/)||[])[1])||null})):[];};
    return {client:chip?.querySelector('.gtm-debug-card__title')?.textContent.trim(),claimed:/Claimed/.test(chip?.textContent||''),server:section('Outgoing HTTP Requests from Server'),browser:section('Outgoing HTTP Requests from Browser')};});
}
