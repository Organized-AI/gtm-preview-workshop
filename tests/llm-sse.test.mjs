import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {parseSSE,readRequest,decodeStream,decodeLLM,inputKind,roleOf,providerOf,settingsOf} from '../runtime/local/llm-sse.mjs';import {check} from '../runtime/local/checks.mjs';
const fx=name=>readFileSync(new URL(`./fixtures/llm-sse/${name}`,import.meta.url),'utf8');

test('WHATWG parsing: multi-line data, comments, CRLF, ids, incomplete tail dropped',()=>{
 assert.deepEqual(parseSSE('event: a\r\ndata: one\r\ndata:two\r\nid: 7\r\n\r\n: comment\n\ndata: tail'),[{event:'a',data:'one\ntwo',id:'7'}]);
 assert.deepEqual(parseSSE('event: ping\n\n'),[],'events without data are not dispatched');
});

test('Chat Completions: chunks plus [DONE], usage from final chunk',()=>{
 const s=decodeStream(fx('chat-completions.sse'));
 assert.equal(s.api,'chat_completions');assert.equal(s.events,6);assert.deepEqual(s.byType,{'chat.completion.chunk':5,'[DONE]':1});
 assert.equal(s.terminal,'[DONE]');assert.equal(s.complete,true);assert.deepEqual(s.usage,{input_tokens:42,cached_input_tokens:32,output_tokens:2});
});

test('Responses: typed events, response.completed terminal, no [DONE]',()=>{
 const s=decodeStream(fx('responses.sse'));
 assert.equal(s.api,'responses');assert.equal(s.events,6);assert.equal(s.byType['response.output_text.delta'],2);assert.equal(s.byType['response.function_call_arguments.delta'],1);
 assert.equal(s.terminal,'response.completed');assert.equal(s.complete,true);assert.equal(s.usage.input_tokens,120);
});

test('Assistants: thread.* events end with event: done',()=>{
 const s=decodeStream(fx('assistants.sse'));
 assert.equal(s.api,'assistants');assert.equal(s.terminal,'done');assert.equal(s.complete,true);assert.equal(s.usage.input_tokens,15);
});

test('truncated stream is counted but incomplete',()=>{
 const s=decodeStream(fx('responses-truncated.sse'));
 assert.equal(s.api,'responses');assert.equal(s.events,1);assert.equal(s.terminal,null);assert.equal(s.complete,false);
});

test('request inputs counted by kind and role, content never retained',()=>{
 const chat=readRequest(JSON.stringify({model:'gpt-5.2',stream:true,messages:[{role:'system',content:'secret system'},{role:'user',content:'private@example.com'},{role:'assistant',content:'x'},{role:'tool',tool_call_id:'c1',content:'y'}],tools:[{type:'function',function:{name:'f'}}]}));
 assert.deepEqual(chat.inputs,{items:4,byKind:{system:1,user:1,assistant:1,tool:1},byRole:{user:3,assistant:1},tools:1});
 const responses=readRequest({model:'gpt-5.2',instructions:'secret',input:[{role:'developer',content:'d'},{type:'message',role:'user',content:[{type:'input_text',text:'t'}]},{type:'function_call',call_id:'c',arguments:'{}'},{type:'function_call_output',call_id:'c',output:'o'}]});
 assert.deepEqual(responses.inputs.byKind,{instructions:1,developer:1,user:1,function_call:1,function_call_output:1});
 assert.deepEqual(responses.inputs.byRole,{user:4,assistant:1});
 assert.deepEqual(readRequest({model:'claude-sonnet-5-5',system:'secret',messages:[{role:'user',content:'hi'}]}).kinds,['system','user']);
 assert.equal(readRequest({input:'just a string'}).inputs.byKind.user,1);assert.equal(readRequest('not json'),null);
 assert.doesNotMatch(JSON.stringify([chat,responses]),/secret|private@|input_text/);
 assert.equal(inputKind({}),'unknown');assert.equal(roleOf('reasoning'),'assistant');assert.equal(roleOf('function_call_output'),'user');
});

test('provider from host, gateway path, model prefix or model family',()=>{
 assert.deepEqual(providerOf('https://api.openai.com/v1/responses'),{provider:'openai',via:null,source:'host'});
 assert.equal(providerOf('https://my-res.openai.azure.com/openai/deployments/x/chat/completions').provider,'azure_openai');
 assert.deepEqual(providerOf('https://gateway.ai.cloudflare.com/v1/acct/gw/anthropic/v1/messages'),{provider:'anthropic',via:'cloudflare_ai_gateway',source:'host'});
 assert.deepEqual(providerOf('https://openrouter.ai/api/v1/chat/completions','google/gemini-3-pro'),{provider:'google',via:'openrouter',source:'model'});
 assert.deepEqual(providerOf('https://shop.example/api/chat','claude-sonnet-5-5'),{provider:'anthropic',via:null,source:'model'});
 assert.deepEqual(providerOf('https://shop.example/api/chat',null),{provider:'unknown',via:null,source:'unknown'});
});

test('settings are allow-listed; free text and identifiers excluded',()=>{
 const s=settingsOf({temperature:0.2,top_p:1,max_output_tokens:500,seed:7,stream:true,stream_options:{include_usage:true},reasoning:{effort:'high',summary:'auto'},text:{format:{type:'json_schema',schema:{secret:1}},verbosity:'low'},tool_choice:{type:'function',name:'secret_fn'},stop:['SECRET'],tools:[{type:'function'},{type:'web_search'}],user:'user-123',metadata:{email:'private@example.com'},prompt_cache_key:'k',safety_identifier:'id'});
 assert.deepEqual(s,{temperature:0.2,top_p:1,max_output_tokens:500,seed:7,stream:true,include_usage:true,reasoning_effort:'high',reasoning_summary:'auto',verbosity:'low',response_format:'json_schema',tool_choice:'function',stop_sequences:1,tool_types:['function','web_search']});
 assert.deepEqual(settingsOf({thinking:{type:'enabled',budget_tokens:2048},top_k:40,stop_sequences:['a','b']}),{top_k:40,thinking:'enabled',thinking_budget_tokens:2048,stop_sequences:2});
});

test('Anthropic Messages: message_stop terminal, usage merged across frames',()=>{
 const s=decodeStream(fx('anthropic-messages.sse'));
 assert.equal(s.api,'anthropic_messages');assert.equal(s.model,'claude-sonnet-5-5');assert.equal(s.terminal,'message_stop');assert.equal(s.complete,true);
 assert.deepEqual(s.usage,{input_tokens:25,cached_input_tokens:10,output_tokens:4});
});

test('every event row carries role, provider, model, api and step',()=>{
 const o=decodeLLM({url:'https://api.openai.com/v1/responses',contentType:'text/event-stream',postData:JSON.stringify({model:'gpt-5.2',instructions:'secret',temperature:0.3,input:[{role:'user',content:'private@example.com'}]}),body:fx('responses.sse'),status:200,step:'ask'});
 assert.equal(o.provider,'openai');assert.deepEqual(o.model,{requested:'gpt-5.2',served:'gpt-5.2-2026-10-01'});assert.deepEqual(o.settings,{temperature:0.3});
 assert.equal(o.events.length,8);
 assert.deepEqual(o.events[0],{seq:0,role:'user',source:'input',kind:'instructions',provider:'openai',model:'gpt-5.2-2026-10-01',api:'responses',step:'ask'});
 assert.deepEqual(o.events[2],{seq:2,role:'assistant',source:'output',type:'response.created',provider:'openai',model:'gpt-5.2-2026-10-01',api:'responses',step:'ask'});
 assert(o.events.every(e=>['user','assistant'].includes(e.role)&&e.provider&&e.model&&e.api&&e.step));
 assert.deepEqual(o.events.map(e=>e.role),['user','user',...Array(6).fill('assistant')]);
 assert.doesNotMatch(JSON.stringify(o),/secret|private@|Private answer/);
 const many='data: {"object":"chat.completion.chunk"}\n\n'.repeat(1200);
 const big=decodeLLM({url:'https://api.openai.com/v1/chat/completions',contentType:'text/event-stream',body:many,step:'s'});
 assert.equal(big.events.length,1000);assert.equal(big.events_truncated,200);assert.equal(big.stream.events,1200,'counts stay exact when rows are capped');
});

test('decodeLLM only fires for event streams and keeps host only',()=>{
 assert.equal(decodeLLM({url:'https://api.openai.com/v1/responses',contentType:'application/json',body:'{}'}),null);
 const o=decodeLLM({url:'https://api.openai.com/v1/chat/completions?key=secret',contentType:'text/event-stream; charset=utf-8',postData:'{"messages":[{"role":"user","content":"hi"}]}',body:fx('chat-completions.sse'),status:200,step:'ask'});
 assert.equal(o.host,'api.openai.com');assert.equal(o.inputs.items,1);assert.equal(o.provider,'openai');assert.equal(o.model.served,'gpt-5.2');assert.equal(o.stream.events,6);assert.doesNotMatch(JSON.stringify(o),/secret|Private answer/);
});

test('checks report incomplete streams and summarize LLM totals',()=>{
 const ok=decodeLLM({url:'https://x/v1/responses',contentType:'text/event-stream',postData:'{"input":"a"}',body:fx('responses.sse'),step:'s'});
 const cut=decodeLLM({url:'https://x/v1/responses',contentType:'text/event-stream',postData:'{"input":[{"role":"user","content":"a"},{"role":"user","content":"b"}]}',body:fx('responses-truncated.sse'),step:'s'});
 const r=check({steps:[{id:'s'}],events:[],hits:[],messages:[],console:[],llm:[ok,cut]});
 assert.deepEqual(r.findings.map(f=>f.kind),['llm_stream_incomplete']);
 assert.deepEqual(r.summary.llm,{streams:2,events:7,inputs:3,input_tokens:120,output_tokens:9,by_role:{user:3,assistant:7},providers:['openai','unknown'],models:['gpt-5.2-2026-10-01']});
 assert.equal(check({steps:[],events:[],hits:[],messages:[],console:[]}).summary.llm,undefined,'no llm key when nothing streamed');
});
