// After the visit: attach component verification (from the suite) and the container audit to a run,
// then write audit.json, report.md, live.html and report.html.
//   node scripts/report/finalize-preview.mjs <run dir> [--suite-from=<suite dir>]
// The CLI form re-reads the drafts (no hits are sent) and refuses a suite result from a different draft.
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {auditContainers,loadDecisions} from '../../runtime/local/container-audit.mjs';
import {renderLive,renderJourneyReport} from './journey-live.mjs';
import {inventoryFromDrafts,renderPreviewReport} from './preview-report.mjs';

export async function loadVerification(suiteDir,drafts){
  let r;try{r=JSON.parse(await readFile(join(suiteDir,'result.json'),'utf8'));}catch{return null;}
  const identity=drafts.web.draftHash+':'+drafts.server?.draftHash;
  if(r.draftIdentity!==identity)return {status:'stale',note:'Verification results belong to a different draft and were ignored.'};
  return {status:r.partial?'partial':'complete',readiness:r.readiness,coverage:r.coverage,date:r.date,summary:r.summary,findings:r.findings,scenarios:r.scenarios.map(s=>({id:s.id,executed:s.executed})),guard:r.guard,
    components:r.components.map(c=>({lane:c.lane,kind:c.kind,id:c.id,name:c.name,status:c.status,reason:c.reason,cases:c.cases.map(x=>({name:x.name,result:x.result}))}))};
}

export async function finalizePreview(out,run,{drafts,siteEmits}){
  run.audit=auditContainers(drafts,{verification:run.verification?.components?run.verification:undefined,siteEmits,decisions:await loadDecisions(run.site)});
  await writeFile(join(out,'inventory.json'),JSON.stringify(inventoryFromDrafts(drafts),null,2));
  await writeFile(join(out,'audit.json'),JSON.stringify({site:run.site,date:new Date().toISOString(),draftIdentity:drafts.web.draftHash+':'+(drafts.server?.draftHash||''),applied:false,...run.audit},null,2));
  await writeFile(join(out,'run.json'),JSON.stringify(run,null,2));
  await writeFile(join(out,'report.md'),renderJourneyReport(run));
  await writeFile(join(out,'live.html'),renderLive(run));
  return renderPreviewReport(out);
}

if(import.meta.url===`file://${process.argv[1]}`){
  const out=process.argv[2],from=process.argv.find(a=>a.startsWith('--suite-from='))?.slice(13);
  const {discover}=await import('../live/discover.mjs');
  const run=JSON.parse(await readFile(join(out,'run.json'),'utf8'));
  const found=await discover(run.site,{web:run.target.web.id,server:run.target.server?.id||'none',webWorkspace:run.target.web.workspace,serverWorkspace:run.target.server?.workspace,allowUnflagged:run.allowUnflagged||[]});
  const v=await loadVerification(from||join(out,'suite'),found.drafts);
  if(v)run.verification=v;
  console.log(JSON.stringify({report:await finalizePreview(out,run,found),verification:run.verification?.status||'none',audit:run.audit.summary}));
}
