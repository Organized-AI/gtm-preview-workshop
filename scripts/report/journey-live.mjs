// Live viewer (auto-refreshing HTML) and Markdown report for a real-traffic Preview run.
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const cell=v=>String(v??'').replace(/\|/g,'\\|').replace(/\s+/g,' ').trim();

function vendorSummary(run){
  const by=new Map();
  for(const s of run.steps)for(const e of s.server||[])for(const o of e.outgoing||[]){
    const k=`${o.host} (${o.side})`;const v=by.get(k)||{statuses:new Map(),placeholder:false};
    v.statuses.set(o.status??'no status',(v.statuses.get(o.status??'no status')||0)+1);v.placeholder||=o.placeholder;by.set(k,v);
  }
  return [...by].map(([k,v])=>({destination:k,responses:[...v.statuses].map(([s,n])=>`${s} ×${n}`).join(', '),placeholder:v.placeholder}));
}

function verificationBlock(run){
  const v=run.verification;if(!v)return '';
  if(v.status==='running')return `<section class="step"><h2>Verifying every component…</h2><p>${v.done} scenarios done${v.current?`, last: <span class="ev">${esc(v.current)}</span>`:''}. One scenario per trigger, each checked in Tag Assistant and server Preview.</p></section>`;
  if(!v.components)return `<section class="step skipped"><h2>Component verification: ${esc(v.status)}</h2><p>${esc(v.note||'')}</p></section>`;
  const kinds=Object.entries(v.summary.byLaneKind),cols=Object.keys(v.summary.byStatus).filter(s=>v.summary.byStatus[s]);
  return `<section class="step"><h2>All ${v.summary.total} components tested <small>${esc(v.readiness)} · coverage ${esc(v.coverage)}</small></h2>
<table><tr><th></th>${cols.map(c=>`<th>${esc(c.toLowerCase())}</th>`).join('')}</tr>${kinds.map(([k,row])=>`<tr><td>${esc(k)}</td>${cols.map(c=>`<td class="${c==='FAILED'&&row[c]?'bad':c==='VERIFIED'?'ok':''}">${row[c]||0}</td>`).join('')}</tr>`).join('')}</table>
${v.components.filter(c=>c.status==='FAILED').map(c=>`<p class="bad">${esc(c.lane)} ${esc(c.kind)} ${esc(c.name)}: ${esc(c.reason)}</p>`).join('')}</section>`;
}
function auditBlock(run){
  const a=run.audit;if(!a)return '';
  return `<section class="step"><h2>Container audit <small>${a.summary.proposals} proposed workspace changes covering ${a.summary.componentsTouched} components · nothing applied</small></h2>
${a.proposals.map(p=>`<p><b>${esc(p.kept?'kept on purpose':p.action)}</b> · ${esc(p.lane)} · ${esc(p.title)}<br><span class="status">${esc(p.kept?p.kept.reason:p.reason)}</span></p>`).join('')||'<p>Nothing to clean up.</p>'}</section>`;
}

export function renderLive(run){
  const done=run.status!=='running'&&run.verification?.status!=='running'&&(!!run.audit||run.status==='stopped');
  const steps=[...run.steps].reverse().map(s=>s.skipped?`<section class="step skipped"><h2>${s.n}. ${esc(s.action)}</h2><p>Skipped: ${esc(s.skipped)}</p></section>`:`
<section class="step"><h2>${s.n}. ${esc(s.action)} <small>${esc(s.url)}</small></h2>
<div class="tags"><div><b>Web</b> ${s.web.length?s.web.map(e=>`<span class="ev">${esc(e.event)}</span>${e.fired.length?': '+e.fired.map(f=>esc(f.name)).join(', '):''}`).join('<br>'):'no new events'}</div>
${s.shots.server?`<div><b>Server</b> ${s.server.length?s.server.map(e=>`<span class="ev">${esc(e.event)}</span> via ${esc(e.client||'no client')}${e.fired.length?': '+e.fired.map(f=>`${esc(f.name)}${f.status?` <i class="${/fail/i.test(f.status)?'bad':'ok'}">${esc(f.status)}</i>`:''}`).join(', '):''}`).join('<br>'):'no new requests'}</div>`:''}</div>
<div class="shots">${Object.entries(s.shots).map(([k,p])=>`<figure><figcaption>${k==='web'?'Tag Assistant (web)':k==='server'?'Server Preview':'Site'}</figcaption><a href="${p}"><img src="${p}?v=${s.n}" alt="${k} at step ${s.n}"></a></figure>`).join('')}</div></section>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${done?'':'<meta http-equiv="refresh" content="2">'}<title>GTM Preview run</title>
<style>:root{--bg:#f7f7f5;--fg:#1d1d1b;--mut:#6b6b66;--card:#fff;--line:#e3e3de;--ok:#1d7a46;--bad:#b3261e}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--fg:#ececea;--mut:#a3a39e;--card:#1f1f1e;--line:#33332f;--ok:#5fc48a;--bad:#ff8a80}}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif}main{max-width:1500px;margin:0 auto;padding:16px}
header{display:flex;flex-wrap:wrap;gap:8px 24px;align-items:baseline}h1{font-size:20px;margin:0}.status{color:var(--mut)}
.step{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:14px 0}.step h2{font-size:16px;margin:0 0 8px}.step small{color:var(--mut);font-weight:400}
.tags{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:8px;margin-bottom:10px}.ev{font-family:ui-monospace,monospace}
.shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:10px}figure{margin:0}figcaption{color:var(--mut);font-size:12px;margin-bottom:4px}
img{width:100%;border:1px solid var(--line);border-radius:6px}.ok{color:var(--ok);font-style:normal}.bad{color:var(--bad);font-style:normal}.skipped{opacity:.7}
table{border-collapse:collapse}td,th{border-bottom:1px solid var(--line);padding:3px 10px 3px 0;text-align:left}</style></head><body><main>
<header><h1>GTM Preview · ${esc(new URL(run.site).hostname)}</h1><span class="status">${done?`Finished (${esc(run.status)})`:'Running… this page refreshes every 2 seconds'} · web ${esc(run.target.web.id)}${run.target.server?` · server ${esc(run.target.server.id)}`:''}</span></header>
${done?'<p><a href="report.html"><b>Open the finished report →</b></a></p>':''}${run.error?`<p class="bad">Stopped: ${esc(run.error)}</p>`:''}
${run.debugTraffic?.some(v=>v.unflagged&&v.unflagged>v.placeholder)?'<p class="bad">Some vendor hits were sent without a debug flag to real accounts. See report.md.</p>':''}
<table>${run.checks.map(c=>`<tr><td>${esc(c.status)}</td><td>${esc(c.name)}</td><td>${esc(c.detail)}</td></tr>`).join('')}</table>
${verificationBlock(run)}${auditBlock(run)}
${steps||'<p>Connecting Tag Assistant and server Preview…</p>'}</main></body></html>`;
}

export function renderJourneyReport(run){
  const L=[];
  L.push(`# GTM Preview run · ${new URL(run.site).hostname}`,'',`${run.date} · status **${run.status}**${run.error?` · stopped: ${run.error}`:''}`,'',
    `Web ${run.target.web.id} "${run.target.web.name}" (workspace "${run.target.web.workspaceName}")${run.target.server?` · server ${run.target.server.id} "${run.target.server.name}" (workspace "${run.target.server.workspaceName}") at ${run.target.server.url}`:' · no server container'}`,'',
    'This was a real visit under Preview: tags fired for real and vendors received real hits flagged as debug traffic. Forms were blocked; sign-in, cart, checkout and download links were not followed. Nothing was released. A tag firing here is not proof that a vendor accepted it, and this run is not a full validation: see the component check for what each tag, trigger and variable did.','',
    '## Checks','','| Status | Check | Detail |','|---|---|---|',...run.checks.map(c=>`| ${c.status} | ${cell(c.name)} | ${cell(c.detail)} |`),'');
  L.push('## Steps','','| # | Action | Page | Web events → tags fired | Server events → tags | Screenshots |','|---|---|---|---|---|---|');
  for(const s of run.steps){
    if(s.skipped){L.push(`| ${s.n} | ${cell(s.action)} | | skipped: ${cell(s.skipped)} | | |`);continue;}
    const w=s.web.map(e=>`${e.event}${e.fired.length?` → ${e.fired.map(f=>f.name).join(', ')}`:''}`).join('; ')||'none';
    const sv=s.shots.server?(s.server.map(e=>`${e.event} via ${e.client||'?'}${e.fired.length?` → ${e.fired.map(f=>`${f.name}${f.status?` (${f.status})`:''}`).join(', ')}`:''}`).join('; ')||'none'):'n/a';
    L.push(`| ${s.n} | ${cell(s.action)} | ${cell(s.url)} | ${cell(w)} | ${cell(sv)} | ${Object.entries(s.shots).map(([k,p])=>`[${k}](${p})`).join(' ')} |`);
  }
  L.push('','## Debug traffic','','Preview marks hits as debug traffic only where the vendor honours a marker. GA4 does (_dbg=1, shown in DebugView; still counted in reports unless the property has an active Developer traffic data filter). The others have no such marker in these containers, so their hits are ordinary traffic.','');
  if(!run.debugTraffic?.length)L.push('No vendor hits observed.');
  else L.push('| Vendor | Sent from | Debug-flagged | Not flagged | Of those, no real account ID |','|---|---|---|---|---|',...run.debugTraffic.map(v=>`| ${v.vendor} | ${v.side} | ${v.flagged} | ${v.unflagged} | ${v.placeholder} |`));
  if(run.blockedBrowserHits?.length)L.push('','Blocked in the browser by the debug-traffic policy (never sent): '+run.blockedBrowserHits.map(b=>`${b.vendor} ×${b.count}`).join(', ')+'.');
  if(run.allowUnflagged?.length)L.push('','Unflagged hits explicitly allowed for: '+run.allowUnflagged.join(', ')+'.');
  const v=run.verification;
  if(v?.components){L.push('','## Component verification','',`**${v.readiness} · coverage ${v.coverage}** — ${Object.entries(v.summary.byStatus).filter(([,n])=>n).map(([s,n])=>`${n} ${s.toLowerCase()}`).join(', ')} of ${v.summary.total}. Full detail: [suite/report.md](suite/report.md).`);}
  else if(v)L.push('','## Component verification','',`${v.status}: ${v.note||''}`);
  if(run.audit){L.push('','## Container audit: proposed workspace changes','','Proposals only; nothing was changed.','','| Action | Container | Proposal | Components | Why |','|---|---|---|---|---|',...run.audit.proposals.map(p=>`| ${p.kept?'kept on purpose':p.action} | ${p.lane} | ${cell(p.title)} | ${cell(p.components.map(c=>c.name).join(', '))} | ${cell((p.kept?`Owner decision${p.kept.date?' '+p.kept.date:''}: ${p.kept.reason} `:'')+p.reason+(p.caveat?' '+p.caveat:''))} |`));}
  const vendors=vendorSummary(run);
  L.push('','## Outgoing requests seen in server Preview','');
  if(!vendors.length)L.push(run.target.server?'None observed.':'No server container in this run.');
  else L.push('| Destination | Responses | Placeholder ID in URL |','|---|---|---|',...vendors.map(v=>`| ${cell(v.destination)} | ${cell(v.responses)} | ${v.placeholder?'yes':''} |`));
  L.push('','Screenshots show real Preview data for this visit (including client IDs and request URLs); this folder is local and gitignored. Preview tokens and the Google access token are not stored.','',
    `Live viewer: [live.html](live.html) · data: [run.json](run.json)`,'');
  return L.join('\n');
}
