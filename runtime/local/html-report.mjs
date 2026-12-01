// report.html: the same run as report.md, as one self-contained page to open in a browser
// or share. No scripts, no outside files. Built only from the redacted evidence and the
// result, so it holds nothing the other report files do not.

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const okCell=(text,ok)=>`<td class="${ok?'ok':'bad'}">${esc(text)}</td>`;

const CSS=`:root{--bg:#0b0b0a;--panel:#141412;--line:#2a2a26;--ink:#f3f1ea;--mute:#a9a597;--ok:#7cf2a0;--bad:#ff8f6b;--brand:#fbe04d;--code:#0e0e0c;color-scheme:dark}
@media (prefers-color-scheme: light){:root{--bg:#faf8f2;--panel:#fff;--line:#e3dfd3;--ink:#16150f;--mute:#5f5b50;--ok:#1f7a45;--bad:#b8441b;--brand:#8a6d00;--code:#f4f2ea;color-scheme:light}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:28px 16px 40px;display:grid;gap:16px}
.head{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:baseline;justify-content:space-between}
.kicker{font:600 11.5px ui-monospace,Menlo,monospace;letter-spacing:.12em;text-transform:uppercase;color:var(--brand);margin:0}
h1{margin:4px 0 0;font-size:26px;line-height:1.15}
.pill{font:600 12px ui-monospace,Menlo,monospace;padding:4px 12px;border-radius:999px;border:1px solid currentColor}
.pill.ok{color:var(--ok)}.pill.bad{color:var(--bad)}
.verdict{margin:0;padding:12px 14px;border-radius:10px;background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--ok)}
.verdict.bad{border-left-color:var(--bad)}
.box{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px;display:grid;gap:8px;min-width:0}
.box h2{margin:0;font:600 12px ui-monospace,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--mute)}
.wrap{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:14px}
td,th{padding:7px 6px;border-top:1px solid var(--line);text-align:left;vertical-align:top}
tr:first-child td,tr:first-child th{border-top:0}
th{font-weight:500;color:var(--mute);font-size:12.5px}
td.ok,td.bad,td.n{font-family:ui-monospace,Menlo,monospace;font-size:13px;white-space:nowrap}
td.ok{color:var(--ok)}td.bad{color:var(--bad)}
pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:12.5px/1.45 ui-monospace,Menlo,monospace;background:var(--code);border:1px solid var(--line);border-radius:8px;padding:8px 10px}
.foot{color:var(--mute);font-size:12.5px;margin:0}`;

// What each step expected and what its hits were.
function stepRows(evidence){
 const steps=[...(evidence.steps||[])];
 const hits=evidence.hits||[];
 if(hits.some(h=>h.step==='initial')&&!steps.some(s=>s.id==='initial'))steps.unshift({id:'initial'});
 return steps.map(step=>{
  const own=hits.filter(h=>h.step===step.id);
  const sent=own.map(h=>`${h.vendor||'?'} ${h.event||''}`.trim()).join(', ')||'nothing';
  const failed=own.filter(h=>h.failed||h.status>=400).length;
  const status=own.length?(failed?`${failed} of ${own.length} failed`:`${own.length} × ${[...new Set(own.map(h=>h.status))].join('/')}`):'—';
  const met=step.expectedEvent?own.some(h=>h.event===step.expectedEvent)||(evidence.events||[]).some(e=>e.step===step.id&&e.event===step.expectedEvent):null;
  return `<tr><td>${esc(step.id==='initial'?'Page load':step.id)}</td><td class="n">${esc(step.expectedEvent||'—')}</td><td class="n">${esc(sent)}</td>${okCell(status+(met===true?' ✓':met===false?' ✗':''),!failed&&met!==false)}</tr>`;
 }).join('');
}

export function htmlReport({result,evidence={},verdict,status,title='GTM Preview Mode Automation report',when=new Date()}){
 const pass=result.status==='PASS'&&(!verdict||verdict.ok);
 const facts=status?[
  ['Container',status.container],
  ['Workspace',status.workspaceId??'—'],
  ['Draft served',status.gtmJs?.rewritten?`${status.gtmJs.rewritten} time(s), HTTP ${status.gtmJs.status??'—'}${status.gtmJs.via?`, through ${status.gtmJs.via}`:''}`:'no',Boolean(status.gtmJs?.rewritten)&&status.gtmJs.status===200],
  ['Container running on the page',status.containerLoaded?'yes':'no',status.containerLoaded],
  ['Canary',status.canary,status.canary!=='not seen'],
  ['Pages seen',status.pages],
 ]:[];
 const s=result.summary||{};
 facts.push(['Findings',`${result.findings.length}${s.disposed?` (${s.open} open, ${s.disposed} decided)`:''}`,!s.open&&!result.findings.filter(f=>!f.disposition).length]);
 const factRows=facts.map(([k,v,ok])=>`<tr><td>${esc(k)}</td>${ok===undefined?`<td class="n">${esc(v)}</td>`:okCell(v,ok)}</tr>`).join('');
 const findings=result.findings.length?`<div class="wrap"><table><tr><th>Step</th><th>Finding</th><th>Decision</th><th>Evidence</th></tr>${result.findings.map(f=>`<tr><td>${esc(f.step)}</td><td class="n">${esc(f.kind)}</td><td class="n">${esc(f.disposition||'open')}${f.key?`<br>${esc(f.key)}`:''}</td><td><pre>${esc(JSON.stringify(f.evidence,null,1))}</pre></td></tr>`).join('')}</table></div>`:'<p class="foot">No findings.</p>';
 return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head>
<body><main>
<div class="head"><div><p class="kicker">GTM Preview Mode Automation</p><h1>${esc(title.replace(/^GTM Preview Mode Automation:?\s*/,'')||'Report')}</h1></div><span class="pill ${pass?'ok':'bad'}">${esc(result.status)} · ${esc(when.toISOString().slice(0,16).replace('T',' '))} UTC</span></div>
${verdict?`<p class="verdict${verdict.ok?'':' bad'}">${esc(verdict.text)}</p>`:''}
<section class="box"><h2>The run</h2><table>${factRows}</table></section>
<section class="box"><h2>Steps</h2><div class="wrap"><table><tr><th>Step</th><th>Expected</th><th>Sent</th><th>Status</th></tr>${stepRows(evidence)}</table></div></section>
<section class="box"><h2>Findings</h2>${findings}</section>
<p class="foot">Nothing was published. Preview tokens, Google sign-in, full addresses, cookies and form values are not in this report.</p>
</main></body></html>
`;
}
