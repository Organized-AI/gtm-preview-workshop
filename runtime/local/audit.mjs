import {chromium} from 'playwright-core';
import {htmlReport} from './html-report.mjs';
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
import {ensureChrome} from './chrome.mjs';

// Run one local audit in the dedicated Chrome and return {result, evidence}.
// With no `site` it serves and audits the built-in fixture. Nothing is written
// to disk here; callers (the CLI below, tests, a tool) decide what to do with it.
// `explore` adds Browser Use link exploration (needs uv and Python); `inspect` adds a
// chrome-devtools-mcp inspection; `launch` starts the dedicated Chrome if it is not running.
export async function runAudit({site,journeys='fixture/journeys.json',env=process.env,explore=true,inspect=true,launch=false}={}){
 if(site&&new URL(site).hostname!=='127.0.0.1'&&site!==env.TEST_SITE_URL)throw Error('Real-site runs require TEST_SITE_URL authorization');
 let server,browser,page;
 try{
  if(!site)server=await startFixture(0);
  const url=site||`http://127.0.0.1:${server.address().port}`;
  const config=JSON.parse(await readFile(journeys));
  if(launch)await ensureChrome();else assertDedicatedChrome();
  browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
  const context=browser.contexts()[0];
  const tap=await observe(context,{serverOrigin:env.SGTM_ORIGIN});
  page=await context.newPage();
  await runJourney(page,config,tap,url);

  let exploration={status:'SKIPPED',reason:'exploration off'};
  if(explore){
   tap.setStep('exploration');
   const cdp=await context.newCDPSession(page);const {targetInfo}=await cdp.send('Target.getTargetInfo');
   const budget=String(Math.max(0,config.pageBudget-tap.observations.navigation.length));
   const {stdout}=await promisify(execFile)('uv',['run','--project','runtime/local','python','runtime/local/explore.py',targetInfo.targetId,new URL(url).origin,budget],{env:{...env,BROWSER_USE_TELEMETRY:'false'},timeout:60000});
   exploration=JSON.parse(stdout.trim().split('\n').at(-1));
  }
  await tap.flush();

  const evidence=redact(tap.observations);
  let result=check(evidence);
  // Real-site runs apply the operator's local dispositions for this container; the fixture gate never does.
  if(site&&env.GTM_PUBLIC_ID)result=applyDispositions(result,await loadDispositions(await containerDir(env.GTM_PUBLIC_ID)));
  result.inspection=inspect?await (await import('./inspect.mjs')).inspectPage(page.url()):{status:'SKIPPED',reason:'inspection off'};
  result.tags=joinTags(evidence);
  result.exploration=exploration;
  return {result,evidence};
 }finally{
  if(page)await page.close();if(browser)await browser.close();
  if(server){server.close();server.closeAllConnections();}
 }
}

export async function writeReport(out,{result,evidence}){
 await mkdir(out,{recursive:true});
 await writeFile(`${out}/observations.json`,JSON.stringify(evidence,null,2));
 await writeFile(`${out}/result.json`,JSON.stringify(result,null,2));
 await writeFile(`${out}/report.md`,markdown(result));
 await writeFile(`${out}/report.html`,htmlReport({result,evidence,title:'GTM Preview Mode Automation: Audit'}));
}

// CLI: node runtime/local/audit.mjs [--site <url>] [--journeys <file>] [--out <dir>] [--no-explore] [--no-inspect] [--launch-chrome]
// Exit code: 0 pass, 1 findings, 2 the audit itself failed.
if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 const args=process.argv.slice(2);const option=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
 try{
  const out=option('--out','reports/local-latest');
  const run=await runAudit({site:option('--site',undefined),journeys:option('--journeys','fixture/journeys.json'),explore:!args.includes('--no-explore'),inspect:!args.includes('--no-inspect'),launch:args.includes('--launch-chrome')});
  await writeReport(out,run);const {result}=run;
  console.log(`${result.status}: ${result.findings.length} findings${result.summary.disposed?` (${result.summary.disposed} disposed, ${result.summary.open} open)`:''}; ${out}/report.md`);
  process.exitCode=result.status==='FAIL'?1:0;
 }catch(error){
  console.error('Local audit failed:',redact(String(error.message)).replace(/https?:\/\/\S+/g,'[url]').slice(-1600));process.exitCode=2;
 }
}
