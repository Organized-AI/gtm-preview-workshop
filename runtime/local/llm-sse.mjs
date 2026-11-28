// LLM request inputs and streamed SSE responses, reduced to labelled events and counts.
// Contract of record: WHATWG server-sent events, the OpenAI OpenAPI spec and the
// Anthropic Messages streaming docs
// (see https://guide.organizedai.vip/organized-harness-rsi/november-2026/openai-standards/).
// Prompt text, tool arguments, output text, user ids and metadata never leave this
// module: only roles, item types, event names, provider, model, allow-listed
// settings, counts and usage numbers do.

const MAX_EVENTS=1000;

// WHATWG SSE parsing. An event is dispatched on a blank line; a trailing event
// with no blank line is incomplete and discarded, exactly as a browser would.
export function parseSSE(text) {
 const frames=[];let data=[],event='',id;
 for(const line of String(text??'').split(/\r\n|\r|\n/)){
  if(line===''){if(data.length)frames.push({event:event||'message',data:data.join('\n'),...(id!==undefined&&{id})});data=[];event='';continue;}
  if(line.startsWith(':'))continue;
  const i=line.indexOf(':');const field=i<0?line:line.slice(0,i);let value=i<0?'':line.slice(i+1);if(value.startsWith(' '))value=value.slice(1);
  if(field==='data')data.push(value);else if(field==='event')event=value;else if(field==='id'&&!value.includes('\0'))id=value;
 }
 return frames;
}

// Detailed bucket for one request input item.
//  - Chat Completions / Anthropic messages and Responses message items bucket by role.
//  - Responses non-message items (function_call_output, reasoning, ...) bucket by type.
export function inputKind(item) {
 if(typeof item==='string')return 'user';
 if(item?.role&&(item.type===undefined||item.type==='message'))return String(item.role);
 return String(item?.type??'unknown');
}

// Who produced an item: 'assistant' for anything the model generated earlier and
// is being replayed as history, 'user' for everything the caller supplies
// (user, system, developer, instructions and tool results).
const modelProduced=new Set(['assistant','function_call','reasoning','web_search_call','file_search_call','computer_call','code_interpreter_call','image_generation_call','mcp_call','custom_tool_call']);
export function roleOf(kind){return modelProduced.has(kind)?'assistant':'user';}

// Provider from the host that served the stream. Gateways that front several
// providers report the upstream from their URL path or the model prefix.
const hosts=[[/(^|\.)api\.openai\.com$/,'openai'],[/\.openai\.azure\.com$/,'azure_openai'],[/(^|\.)api\.anthropic\.com$/,'anthropic'],[/(^|\.)generativelanguage\.googleapis\.com$/,'google'],[/aiplatform\.googleapis\.com$/,'google_vertex'],[/^bedrock-runtime\..+\.amazonaws\.com$/,'aws_bedrock'],[/(^|\.)api\.groq\.com$/,'groq'],[/(^|\.)api\.mistral\.ai$/,'mistral'],[/(^|\.)api\.x\.ai$/,'xai'],[/(^|\.)api\.deepseek\.com$/,'deepseek'],[/(^|\.)api\.together\.xyz$/,'together']];
const gateways=[[/^gateway\.ai\.cloudflare\.com$/,'cloudflare_ai_gateway'],[/(^|\.)openrouter\.ai$/,'openrouter'],[/^ai-gateway\.vercel\.sh$/,'vercel_ai_gateway']];
// Fallback when a site relays the stream through its own backend.
const modelFamilies=[[/^(gpt-|o\d|chatgpt|davinci|text-embedding)/i,'openai'],[/^claude/i,'anthropic'],[/^gemini/i,'google'],[/^(mistral|mixtral|codestral|magistral)/i,'mistral'],[/^grok/i,'xai'],[/^deepseek/i,'deepseek'],[/^llama/i,'meta']];
export function providerOf(url,model){
 let u;try{u=new URL(url);}catch{}
 const host=u?.hostname||'';
 for(const [re,name] of hosts)if(re.test(host))return {provider:name,via:null,source:'host'};
 const via=gateways.find(([re])=>re.test(host))?.[1]||null;
 if(via==='cloudflare_ai_gateway'){const seg=u.pathname.split('/')[4];if(seg)return {provider:seg.toLowerCase(),via,source:'host'};}
 if(typeof model==='string'&&model.includes('/'))return {provider:model.split('/')[0].toLowerCase(),via,source:'model'};
 const fam=typeof model==='string'&&modelFamilies.find(([re])=>re.test(model))?.[1];
 return fam?{provider:fam,via,source:'model'}:{provider:'unknown',via,source:'unknown'};
}

// Allow-listed generation settings. Free text (stop sequences, user, metadata,
// prompt_cache_key, safety_identifier) is excluded or reduced to a count.
const scalars=['temperature','top_p','top_k','max_tokens','max_completion_tokens','max_output_tokens','frequency_penalty','presence_penalty','seed','n','stream','parallel_tool_calls','service_tier','store','truncation','reasoning_effort','verbosity','logprobs','top_logprobs'];
const nested={'stream_options.include_usage':'include_usage','reasoning.effort':'reasoning_effort','reasoning.summary':'reasoning_summary','text.verbosity':'verbosity','text.format.type':'response_format','response_format.type':'response_format','thinking.type':'thinking','thinking.budget_tokens':'thinking_budget_tokens'};
export function settingsOf(j){
 const out={};const keep=(k,v)=>{if(typeof v==='number'||typeof v==='boolean')out[k]=v;else if(typeof v==='string')out[k]=v.slice(0,40);};
 for(const k of scalars)keep(k,j[k]);
 for(const [path,k] of Object.entries(nested))keep(k,path.split('.').reduce((o,p)=>o?.[p],j));
 if(j.tool_choice!==undefined)keep('tool_choice',typeof j.tool_choice==='string'?j.tool_choice:j.tool_choice?.type);
 const stops=j.stop??j.stop_sequences;if(stops!==undefined&&stops!==null)out.stop_sequences=Array.isArray(stops)?stops.length:1;
 if(Array.isArray(j.tools)&&j.tools.length)out.tool_types=[...new Set(j.tools.map(t=>String(t?.type||'custom').slice(0,40)))].sort();
 return out;
}

// Read one LLM request body without retaining any content.
export function readRequest(body) {
 let j;try{j=typeof body==='string'?JSON.parse(body):body;}catch{return null;}
 if(!j||typeof j!=='object')return null;
 const items=Array.isArray(j.messages)?j.messages:typeof j.input==='string'?[j.input]:Array.isArray(j.input)?j.input:[];
 const kinds=items.map(inputKind);
 // Responses `instructions` and Anthropic top-level `system` are inputs too.
 if(typeof j.instructions==='string'&&j.instructions)kinds.unshift('instructions');
 if((typeof j.system==='string'&&j.system)||(Array.isArray(j.system)&&j.system.length))kinds.unshift('system');
 const byKind={},byRole={user:0,assistant:0};for(const k of kinds){byKind[k]=(byKind[k]||0)+1;byRole[roleOf(k)]++;}
 return {model:typeof j.model==='string'?j.model.slice(0,80):null,settings:settingsOf(j),kinds,inputs:{items:kinds.length,byKind,byRole,tools:Array.isArray(j.tools)?j.tools.length:0}};
}

// Event type for one frame. Chat Completions frames carry no `event:` line, so
// the object type (or the [DONE] sentinel) names them.
function frameType(frame,json){
 // Explicit names win: Assistants ends with `event: done` *and* `data: [DONE]`.
 if(frame.event!=='message')return frame.event;
 if(frame.data==='[DONE]')return '[DONE]';
 return json?.type||json?.object||'message';
}
function familyOf(types){
 if(types.some(t=>t.startsWith('response.')))return 'responses';
 if(types.some(t=>t.startsWith('thread.')))return 'assistants';
 if(types.includes('chat.completion.chunk'))return 'chat_completions';
 if(types.some(t=>t==='message_start'||t==='message_stop'||t.startsWith('content_block_')))return 'anthropic_messages';
 return 'unknown';
}
const terminals={responses:['response.completed','response.failed','response.incomplete'],assistants:['done'],chat_completions:['[DONE]'],anthropic_messages:['message_stop','error']};
const failed=new Set(['response.failed','response.incomplete','error']);

// Usage arrives on different frames per API, and Anthropic splits it across
// message_start (input) and message_delta (output), so merge field by field.
function usageOf(json){
 const u=json?.usage||json?.response?.usage||json?.message?.usage;if(!u||typeof u!=='object')return null;
 const num=v=>typeof v==='number'?v:null;
 return {input_tokens:num(u.input_tokens??u.prompt_tokens),cached_input_tokens:num((u.input_tokens_details??u.prompt_tokens_details)?.cached_tokens??u.cache_read_input_tokens),output_tokens:num(u.output_tokens??u.completion_tokens)};
}
const servedModel=json=>[json?.model,json?.response?.model,json?.message?.model].find(m=>typeof m==='string');

export function decodeStream(text) {
 const frames=parseSSE(text);const byType={};let usage=null,model=null,malformed=0;const types=[];
 for(const f of frames){
  let json=null;if(f.data!=='[DONE]'){try{json=JSON.parse(f.data);}catch{malformed++;}}
  const t=frameType(f,json);types.push(t);byType[t]=(byType[t]||0)+1;
  const u=usageOf(json);if(u){usage??={input_tokens:null,cached_input_tokens:null,output_tokens:null};for(const k in u)if(u[k]!==null)usage[k]=u[k];}
  model=servedModel(json)?.slice(0,80)??model;
 }
 const api=familyOf(types);const ends=terminals[api]||[];const last=[...types].reverse().find(t=>ends.includes(t))??null;
 return {api,model,types,events:frames.length,byType,terminal:last,complete:last!==null&&!failed.has(last),malformed,usage};
}

// One observation per streamed response. Host only, never the full URL.
// `events` lists every input item and every SSE event, each labelled with
// role (user | assistant), provider, model, api and step.
export function decodeLLM(raw) {
 if(!/text\/event-stream/i.test(raw.contentType||''))return null;
 let host=null;try{host=new URL(raw.url).host;}catch{}
 const req=readRequest(raw.postData);const {types,model:served,...stream}=decodeStream(raw.body);
 const model=served||req?.model||null;const {provider,via,source}=providerOf(raw.url,model);
 const base={provider,model,api:stream.api,step:raw.step};
 const rows=[...(req?.kinds||[]).map(kind=>({role:roleOf(kind),source:'input',kind})),...types.map(type=>({role:'assistant',source:'output',type}))];
 const events=rows.slice(0,MAX_EVENTS).map((r,seq)=>({seq,...r,...base}));
 return {host,provider,via,provider_source:source,model:{requested:req?.model??null,served},settings:req?.settings??{},step:raw.step,frame:raw.frame??'main',status:raw.status??null,
  inputs:req?.inputs??null,stream,events,...(rows.length>MAX_EVENTS&&{events_truncated:rows.length-MAX_EVENTS})};
}
