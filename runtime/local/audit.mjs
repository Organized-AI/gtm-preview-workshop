import {readOption} from './cli-args.mjs';
import {chromium} from 'playwright-core';
import {atlasReport,writeShots} from './atlas-report.mjs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pathToFileURL} from 'node:url';
import {startFixture} from '../../fixture/server.mjs';
import {assertDedicatedChrome,redact} from './safety.mjs';
import {observe} from './observers.mjs';
import {runJourney} from './journeys.mjs';
import {check,markdown} from './checks.mjs';
import {joinTags} from './tag-assistant.mjs';
import {containerDir,loadDispositions,applyDispositions} from './dispositions.mjs';
import {ensureChrome,backgroundChrome,ENDPOINT} from './chrome.mjs';
import {detectWebContainers} from './custom-loader.mjs';
import {mergeServerResult} from './sgtm-report.mjs';

// Run one local audit and return {result, evidence}. A `site` is audited in the dedicated Chrome.
// With no `site` it serves the built-in fixture and audits it in a headless Chrome nobody sees. Nothing is written
// to disk here; callers (the CLI below, tests, a tool) decide what to do with it.
// `explore` adds Browser Use link exploration (needs uv and Python); `inspect` adds a
// chrome-devtools-mcp inspection; `launch` starts the dedicated Chrome if it is not running.
export async function runAudit({site,journeys='fixture/journeys.json',env=process.env,explore=true,inspect=true,launch=false,sgtm=false,sgtmShape='stape'}={}){
 if(sgtm&&site)throw Error('sGTM audit currently supports the mock fixture only');
 // Independent synthetic fixture lanes, not live preview orchestration.
 // Required live order: web Preview, server Preview, then replay the journey.
 const serverResult=sgtm?await (await import('./sgtm-fixture-audit.mjs')).auditSgtmFixture({hostingShape:sgtmShape}):null;
 if(site&&new URL(site).hostname!=='127.0.0.1'&&site!==env.TEST_SITE_URL)throw Error('Real-site runs require TEST_SITE_URL authorization');
 let server,browser,page;
 try{
  if(!site)server=await startFixture(0);
  const url=site||`http://127.0.0.1:${server.address().port}`;
  const config=JSON.parse(await readFile(journeys));
  // The built-in fixture never appears in the dedicated Chrome window: it runs headless.
  let context;
  if(site){if(launch)await ensureChrome();else assertDedicatedChrome();browser=await chromium.connectOverCDP(ENDPOINT);context=browser.contexts()[0];}
  else{browser=await backgroundChrome();context=await browser.newContext();}
  const endpoint=browser.endpoint||ENDPOINT;
  const tap=await observe(context,{serverOrigin:env.SGTM_ORIGIN,serverPathPrefix:env.SGTM_PATH_PREFIX});
  page=await context.newPage();
  const shots={};
  await runJourney(page,config,tap,url,{shoot:async id=>{shots[id]=await page.screenshot().catch(()=>null);}});

  let exploration={status:'SKIPPED',reason:'exploration off'};
  if(explore){
   tap.setStep('exploration');
   const cdp=await context.newCDPSession(page);const {targetInfo}=await cdp.send('Target.getTargetInfo');
   const budget=String(Math.max(0,config.pageBudget-tap.observations.navigation.length));
   const {stdout}=await promisify(execFile)('uv',['run','--project','runtime/local','python','runtime/local/explore.py',targetInfo.targetId,new URL(url).origin,budget,...(browser.endpoint?[browser.endpoint]:[])],{env:{...env,BROWSER_USE_TELEMETRY:'false'},timeout:60000});
   exploration=JSON.parse(stdout.trim().split('\n').at(-1));
  }
  await tap.flush();

  const evidence=redact(tap.observations);
  let result=check(evidence);
  if(serverResult)result=mergeServerResult(result,serverResult);
  // Real-site runs apply the operator's local dispositions for this container; the fixture gate never does.
  if(site&&env.GTM_PUBLIC_ID)result=applyDispositions(result,await loadDispositions(await containerDir(env.GTM_PUBLIC_ID)));
  result.inspection=inspect?await (await import('./inspect.mjs')).inspectPage(page.url(),endpoint):{status:'SKIPPED',reason:'inspection off'};
  result.webContainers=await detectWebContainers(page);
  result.tags=joinTags(evidence);
  result.exploration=exploration;
  return {result,evidence,shots};
 }finally{
  if(page)await page.close();if(browser)await browser.close();
  if(server){server.close();server.closeAllConnections();}
 }
}

export async function writeReport(out,{result,evidence,shots={}}){
 await mkdir(out,{recursive:true});
 const files=await writeShots(out,shots);
 await writeFile(`${out}/observations.json`,JSON.stringify(evidence,null,2));
 await writeFile(`${out}/result.json`,JSON.stringify(result,null,2));
 await writeFile(`${out}/report.md`,markdown(result));
 await writeFile(`${out}/report.html`,await atlasReport({result,evidence,shots:files,site:evidence.site,markdown:markdown(result)}));
}

// CLI: node runtime/local/audit.mjs [--site <url>] [--journeys <file>] [--out <dir>] [--no-explore] [--no-inspect] [--launch-chrome] [--sgtm [--sgtm-shape <shape>]]
// Exit code: 0 pass, 1 findings, 2 the audit itself failed.
if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 const args=process.argv.slice(2);const option=(name,fallback)=>readOption(args,name,fallback);
 try{
  const out=option('--out','reports/local-latest');
  const run=await runAudit({site:option('--site',undefined),journeys:option('--journeys','fixture/journeys.json'),explore:!args.includes('--no-explore'),inspect:!args.includes('--no-inspect'),launch:args.includes('--launch-chrome'),sgtm:args.includes('--sgtm'),sgtmShape:option('--sgtm-shape','stape')});
  await writeReport(out,run);const {result}=run;
  console.log(`${result.status}: ${result.findings.length} findings${result.summary.disposed?` (${result.summary.disposed} disposed, ${result.summary.open} open)`:''}; ${out}/report.html`);
  process.exitCode=result.status==='FAIL'?1:0;
 }catch(error){
  console.error('Local audit failed:',redact(String(error.message)).replace(/https?:\/\/\S+/g,'[url]').slice(-1600));process.exitCode=2;
 }
}
