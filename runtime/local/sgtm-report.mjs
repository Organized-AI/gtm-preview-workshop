export function mergeServerResult(web,server){
 const findings=[...web.findings.map(f=>({...f,lane:'web'})),...server.findings.map(f=>({...f,lane:'server'}))];
 return {...web,status:findings.some(f=>f.kind!=='unobservable'&&f.category!=='preview_limitation')?'FAIL':'PASS',findings,server:server.server,summary:{...web.summary,findings:findings.length,...server.summary}};
}
export function serverMarkdown(result){
 if(!result.server)return '';
 return '\n## Server lane (synthetic fixture)\n\nBrowser hit → incoming request → client/event data → tag → vendor response.\n\n| Event | Chain | Explanation | Client | Vendor responses |\n|---|---|---|---|---|\n'+result.server.chains.map(c=>`| ${c.hit.event} | ${c.status} | ${c.reason||''} | ${c.request?.client||''} | ${(c.request?.tags||[]).flatMap(t=>t.outgoing).map(o=>`${o.vendor}: ${o.status} ${JSON.stringify(o.body)}`).join(';')} |`).join('\n')+'\n';
}
