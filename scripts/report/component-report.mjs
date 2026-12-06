// Markdown report for the component suite. Input is already sanitized by the runner.
const cell=v=>String(v??'').replace(/\|/g,'\\|').replace(/\s+/g,' ').trim();
const table=(head,rows)=>[`| ${head.join(' | ')} |`,`|${head.map(()=>'---').join('|')}|`,...rows.map(r=>`| ${r.map(cell).join(' | ')} |`)].join('\n');
const ORDER=['FAILED','BLOCKED BY MISSING CONFIGURATION','NOT EXECUTED','NOT OBSERVABLE IN PREVIEW','NOT APPLICABLE','VERIFIED'];

export function renderReport(result,observations){
  const statuses=ORDER.filter(s=>result.summary.byStatus[s]);
  const lines=[];
  lines.push('# Component-by-component Preview validation','',`**${result.readiness} · coverage ${result.coverage}**`,'',
    `Site ${result.site} · web ${result.webContainer} (workspace ${result.drafts.web.workspace}) · server ${result.serverContainer} (workspace ${result.drafts.server.workspace}) · ${result.date}`,'',
    'Every tag, trigger, variable and client in both drafts has its own test cases. A status is VERIFIED only when the component did the right thing where it should and stayed silent where it should not. Nothing was published and no workspace was edited.','');
  if(result.runError)lines.push(`> Run error: ${result.runError}`,'');

  lines.push('## Result by component type','',table(['Lane and type',...statuses,'Total'],Object.entries(result.summary.byLaneKind).map(([k,v])=>[k,...statuses.map(s=>v[s]||0),Object.values(v).reduce((a,b)=>a+b,0)])),'',
    `Total: ${result.summary.total} components — ${statuses.map(s=>`${result.summary.byStatus[s]} ${s.toLowerCase()}`).join(', ')}.`,'');

  lines.push('## Findings','');
  if(!result.findings.length)lines.push('No findings.','');
  else lines.push(table(['Severity','Finding','Detail'],result.findings.map(f=>[f.severity,f.title,f.detail])),'');

  lines.push('## Scenarios executed','',table(['Scenario','Executed','Web events read','Server events read','Note'],result.scenarios.map(s=>[s.id,s.executed?'yes':'no',observations.web.filter(r=>r.scenario===s.id).length,observations.server.filter(r=>r.scenario===s.id).length,s.reason||s.description||''])),'');

  lines.push('## Event chains','','Browser event → web tags → request to the server container → client → server tags → outgoing requests.','');
  const chains=[];
  for(const s of result.scenarios.filter(s=>s.executed)){
    const webFired=[...new Set(observations.web.filter(r=>r.scenario===s.id).flatMap(r=>r.fired.map(f=>f.name)))];
    const servers=observations.server.filter(r=>r.scenario===s.id);
    if(!servers.length)chains.push([s.id,webFired.length,'none reached the server','','']);
    for(const r of servers)chains.push([s.id,webFired.length,`${r.requestPath} → ${r.client||'unclaimed'}${r.claimed?' (claimed)':''} → ${r.event}`,r.fired.map(f=>`${f.name}${f.status?` (${f.status})`:''}`).join('; ')||'none',r.outgoing.map(o=>`${o.host} ${o.status??'?'}${o.side==='browser'?' (browser pixel)':''}`).join('; ')||'none']);
  }
  lines.push(table(['Scenario','Web tags fired','Server request → client → event','Server tags','Outgoing'],chains),'');

  for(const lane of ['web','server'])for(const kind of ['tag','trigger','variable','builtInVariable','client']){
    const list=result.components.filter(c=>c.lane===lane&&c.kind===kind).sort((a,b)=>ORDER.indexOf(a.status)-ORDER.indexOf(b.status)||a.name.localeCompare(b.name));
    if(!list.length)continue;
    lines.push(`## ${lane} ${kind}s (${list.length})`,'',table(['Component','Status','Evidence','Cases'],list.map(c=>[c.name,c.status,c.reason,c.cases.map(x=>`${x.name}: ${x.result}`).join(', ')])),'');
  }

  const g=result.guard;
  lines.push('## Test isolation','',
    `- Synthetic events were pushed to the dataLayer of the real site under Preview with an artificial fixture (example.com address, AUDIT-* identifiers). No form was submitted and no order was placed.`,
    `- GA4: ${g.rewritten} first-party hits were re-addressed to the unallocated measurement ID ${g.auditTid} before reaching the server container, and ${g.mocked} direct hits to Google were answered locally. Guard verified before synthetic events: ${g.verified?'yes':'no'}. Hits that still carried the real ID: ${g.leaks.length}.${g.preGuard?.length?` ${g.preGuard.length} more real-ID record(s) came from the page that was open before the guard (its own ${[...new Set(g.preGuard.map(x=>x.event))].join(', ')} on unload): a real-visit hit, not a synthetic one.`:''}`,
    `- Because of that, GA4 acceptance by the real property is not shown by this run. Other vendors use placeholder IDs in these drafts, so their responses say nothing about real accounts.`,
    `- Consent: no tag in either draft has an additional consent requirement, so consent-denied behaviour has no container logic to test.`,
    '','## Rerun','','```bash','node scripts/live/run-component-suite.mjs reports/component-suite-next','```','',
    'Evidence: [result.json](result.json) · [observations.json](observations.json). Preview credentials, cookies, client identifiers and full request URLs are not stored.','');
  return lines.join('\n');
}
