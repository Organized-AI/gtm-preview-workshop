// Refuses anything that would publish a Tag Manager container or cut a version.
// Claude Code runs this before each Bash command and each connector (MCP) call while the
// plugin is on. It reads the call as JSON on stdin and answers only when it refuses.
import {pathToFileURL} from 'node:url';

const PUBLISHING=/publish|create_?version|set_?latest/i;
const WHY='The workshop tools never publish: a person does that in Tag Manager.';

// A reason to refuse this call, or null to let it through.
export function refusal({tool_name:name='',tool_input:input={}}={}){
 if(name==='Bash'){
  const command=String(input?.command??'');
  if(/tagmanager\.googleapis\.com|tagmanager\/v[12]\//i.test(command)&&/:(publish|create_version|set_latest)\b/i.test(command))
   return `This command would publish a Tag Manager container or create a version. ${WHY}`;
  return null;
 }
 if(/^mcp__/.test(name)&&/gtm|tag[-_ ]?manager|stape/i.test(name)){
  const tool=name.split('__').pop();
  if(PUBLISHING.test(tool))return `${name} publishes or creates a version. ${WHY}`;
  for(const key of ['action','operation','method','command']){
   const value=input?.[key];
   if(typeof value==='string'&&PUBLISHING.test(value))return `${name} with ${key} "${value}" publishes or creates a version. ${WHY}`;
  }
 }
 return null;
}

if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 let text='';for await(const chunk of process.stdin)text+=chunk;
 let call={};try{call=JSON.parse(text);}catch{}
 const reason=refusal(call);
 if(reason)console.log(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:reason}}));
}
