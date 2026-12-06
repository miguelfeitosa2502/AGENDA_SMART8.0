// Testes simulados (sem rede, sem consumir cota). Rodar:
//   node --experimental-strip-types --test supabase/functions/assistente-ia/ai.test.mjs
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runAssistant,AllProvidersFailed,hasAnyProvider} from "./ai.ts";

const KEYS={GEMINI_API_KEY:"KEY-GEM-SECRET",GROQ_API_KEY:"KEY-GROQ-SECRET",CLOUDFLARE_API_TOKEN:"KEY-CF-SECRET",CLOUDFLARE_ACCOUNT_ID:"acc123"};
const env=k=>KEYS[k];
const TOOLS=[{name:"consultar_tarefas",description:"x",parameters:{type:"object",properties:{status:{type:"string"}}}},{name:"propor_mutacao",description:"y",parameters:{type:"object",properties:{resumo:{type:"string"}},required:["resumo"]}}];
const resp=(status,body)=>({ok:status>=200&&status<300,status,json:async()=>{if(body===undefined)throw new Error("bad json");return body}});
const gText=t=>resp(200,{candidates:[{content:{role:"model",parts:[{text:t}]}}]});
const gCall=(name,args)=>resp(200,{candidates:[{content:{role:"model",parts:[{functionCall:{name,args}}]}}]});
const oText=t=>resp(200,{choices:[{message:{role:"assistant",content:t}}]});
const oCall=(name,args,id="c1")=>resp(200,{choices:[{message:{role:"assistant",content:null,tool_calls:[{id,type:"function",function:{name,arguments:typeof args==="string"?args:JSON.stringify(args)}}]}}]});
const host=u=>u.includes("generativelanguage")?"gemini":u.includes("groq.com")?"groq":u.includes("cloudflare.com")?"cloudflare":"?";
// roteia por provedor; cada handler recebe (url, init, body) e pode ser lista (uma resposta por chamada)
function mock(h){const calls=[];const idx={};const f=async(url,init)=>{const p=host(url),body=JSON.parse(init.body);calls.push({p,url,init,body});
  const v=h[p];if(!v)throw new Error("sem handler "+p);const i=idx[p]=(idx[p]??-1)+1;const x=Array.isArray(v)?v[Math.min(i,v.length-1)]:v;return typeof x==="function"?x(url,init,body):x};f.calls=calls;return f};
const base=(fetchFn,extra={})=>({system:"sys",messages:[{role:"user",content:"oi"}],tools:TOOLS,env,fetchFn,execTool:async()=>({tarefas:[]}),...extra});

test("Gemini responde normalmente", async()=>{
  const f=mock({gemini:gText("olá")});const r=await runAssistant(base(f));
  assert.equal(r.text,"olá");assert.equal(r.provider,"gemini");assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].init.headers["x-goog-api-key"],KEYS.GEMINI_API_KEY);
  assert.equal(f.calls[0].body.tools[0].functionDeclarations[0].parameters.type,"OBJECT");
});
test("Groq funciona isoladamente (Gemini sem chave)", async()=>{
  const f=mock({groq:oText("da groq")});const r=await runAssistant(base(f,{env:k=>k==="GEMINI_API_KEY"?undefined:KEYS[k]}));
  assert.equal(r.provider,"groq");const c=f.calls[0];
  assert.equal(c.url,"https://api.groq.com/openai/v1/chat/completions");assert.equal(c.init.headers.Authorization,"Bearer "+KEYS.GROQ_API_KEY);
  assert.equal(c.body.model,"openai/gpt-oss-120b");assert.equal(c.body.messages[0].role,"system");assert.equal(c.body.tools[0].type,"function");
});
test("Cloudflare funciona isoladamente", async()=>{
  const f=mock({cloudflare:oText("da cf")});const r=await runAssistant(base(f,{env:k=>(k==="CLOUDFLARE_API_TOKEN"||k==="CLOUDFLARE_ACCOUNT_ID")?KEYS[k]:undefined}));
  assert.equal(r.provider,"cloudflare");const c=f.calls[0];
  assert.equal(c.url,"https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1/chat/completions");
  assert.equal(c.init.headers.Authorization,"Bearer "+KEYS.CLOUDFLARE_API_TOKEN);assert.equal(c.body.model,"@cf/meta/llama-3.3-70b-instruct-fp8-fast");
});
test("credenciais da Cloudflare incompletas => provedor ignorado", ()=>{
  assert.equal(hasAnyProvider(k=>k==="CLOUDFLARE_API_TOKEN"?"t":undefined),false);
});
for(const st of [429,503,500,502,504,408]) test(`Gemini HTTP ${st} => Groq`, async()=>{
  const f=mock({gemini:resp(st,{}),groq:oText("groq")});const r=await runAssistant(base(f));
  assert.equal(r.provider,"groq");assert.deepEqual(r.attempts.map(a=>a.provider+":"+a.ok),["gemini:false","groq:true"]);assert.equal(r.attempts[0].kind,"retryable");
});
test("Gemini 429 + Groq 503 => Cloudflare", async()=>{
  const f=mock({gemini:resp(429,{}),groq:resp(503,{}),cloudflare:oText("cf")});const r=await runAssistant(base(f));
  assert.equal(r.provider,"cloudflare");assert.equal(f.calls.length,3);
});
test("os três falham => AllProvidersFailed, sem loop (3 chamadas)", async()=>{
  const f=mock({gemini:resp(429,{}),groq:resp(503,{}),cloudflare:resp(500,{})});
  await assert.rejects(()=>runAssistant(base(f)),e=>e instanceof AllProvidersFailed&&e.attempts.length===3);assert.equal(f.calls.length,3);
});
test("timeout individual => fallback", async()=>{
  const hang=(u,init)=>new Promise((_,rej)=>init.signal.addEventListener("abort",()=>rej(Object.assign(new Error("a"),{name:"AbortError"}))));
  const f=mock({gemini:hang,groq:oText("groq")});const t0=Date.now();const r=await runAssistant(base(f,{timeoutMs:60}));
  assert.equal(r.provider,"groq");assert.ok(Date.now()-t0<2000);assert.equal(r.attempts[0].status,408);
});
test("erro de conexão => fallback", async()=>{
  const f=mock({gemini:()=>{throw new TypeError("fetch failed")},groq:oText("ok")});assert.equal((await runAssistant(base(f))).provider,"groq");
});
test("resposta vazia / JSON inválido / sem candidates => fallback", async()=>{
  for(const bad of [resp(200,{candidates:[{content:{parts:[]}}]}),resp(200,{}),resp(200,undefined),resp(200,{candidates:[{content:{parts:[{text:"  "}]}}]})]){
    const f=mock({gemini:bad,groq:oText("ok")});const r=await runAssistant(base(f));assert.equal(r.provider,"groq");assert.equal(r.attempts[0].kind,"invalid");}
});
test("argumentos de ferramenta malformados no Groq => Cloudflare", async()=>{
  const f=mock({gemini:resp(503,{}),groq:oCall("consultar_tarefas","{nao-json"),cloudflare:oText("cf")});assert.equal((await runAssistant(base(f))).provider,"cloudflare");
});
test("400/401/403/404 do provedor (chave/modelo/formato) => fallback classificado como config", async()=>{
  for(const st of [400,401,403,404]){const f=mock({gemini:resp(st,{}),groq:oText("ok")});const r=await runAssistant(base(f));assert.equal(r.provider,"groq");assert.equal(r.attempts[0].kind,"config");}
});
test("ferramenta + continuidade: Gemini chama ferramenta, Gemini cai, Groq continua com TODO o contexto", async()=>{
  const f=mock({gemini:[gCall("consultar_tarefas",{status:"pendente"}),resp(503,{})],groq:oText("Você tem 1 tarefa.")});
  const exec=async(n,a)=>{assert.equal(n,"consultar_tarefas");assert.equal(a.status,"pendente");return{tarefas:[{titulo:"Pagar luz"}]}};
  const r=await runAssistant(base(f,{execTool:exec,messages:[{role:"user",content:"oi"},{role:"assistant",content:"olá!"},{role:"user",content:"minhas tarefas?"}]}));
  assert.equal(r.text,"Você tem 1 tarefa.");assert.equal(r.provider,"groq");
  const g=f.calls.find(c=>c.p==="groq").body.messages;
  assert.deepEqual(g.map(m=>m.role),["system","user","assistant","user","assistant","tool"]);
  assert.equal(g[1].content,"oi");assert.equal(g[2].content,"olá!");assert.equal(g[3].content,"minhas tarefas?");
  assert.equal(g[4].tool_calls[0].function.name,"consultar_tarefas");assert.deepEqual(JSON.parse(g[4].tool_calls[0].function.arguments),{status:"pendente"});
  assert.equal(g[5].tool_call_id,g[4].tool_calls[0].id);assert.match(g[5].content,/Pagar luz/);
});
test("ferramenta no Groq, depois Cloudflare continua (resultado da ferramenta preservado)", async()=>{
  const f=mock({gemini:resp(429,{}),groq:[oCall("consultar_tarefas",{}),resp(500,{})],cloudflare:oText("ok cf")});
  const r=await runAssistant(base(f,{execTool:async()=>({tarefas:[{titulo:"X"}]})}));assert.equal(r.provider,"cloudflare");
  const m=f.calls.find(c=>c.p==="cloudflare").body.messages;assert.equal(m.at(-1).role,"tool");assert.match(m.at(-1).content,/"X"/);
});
test("Gemini → ferramenta → Gemini (histórico de functionCall/functionResponse correto)", async()=>{
  const f=mock({gemini:[gCall("consultar_tarefas",{}),gText("pronto")]});const r=await runAssistant(base(f));
  const c=f.calls[1].body.contents;assert.deepEqual(c.map(x=>x.role),["user","model","user"]);
  assert.ok(c[1].parts[0].functionCall);assert.equal(c[2].parts[0].functionResponse.name,"consultar_tarefas");assert.equal(r.provider,"gemini");
});
test("provedor que falhou não é reutilizado nas rodadas seguintes (poupa cota)", async()=>{
  const f=mock({gemini:resp(429,{}),groq:[oCall("consultar_tarefas",{}),oText("fim")]});await runAssistant(base(f));
  assert.equal(f.calls.filter(c=>c.p==="gemini").length,1);assert.equal(f.calls.filter(c=>c.p==="groq").length,2);
});
test("limite de rodadas de ferramentas (sem loop infinito)", async()=>{
  const f=mock({gemini:gCall("consultar_tarefas",{})});let n=0;
  const r=await runAssistant(base(f,{maxRounds:3,execTool:async()=>{n++;return{}}}));
  assert.equal(n,3);assert.ok(f.calls.length<=4);assert.equal(typeof r.text,"string");
});
test("propor_mutacao só devolve proposta: executor recebe a chamada, nenhum dado é gravado pela camada de IA", async()=>{
  const f=mock({gemini:[gCall("propor_mutacao",{resumo:"Criar tarefa X"}),gText("Confirme abaixo.")]});const seen=[];
  const r=await runAssistant(base(f,{execTool:async(n,a)=>{seen.push(n);return{status:"aguardando_confirmacao_usuario"}}}));
  assert.deepEqual(seen,["propor_mutacao"]);assert.equal(r.text,"Confirme abaixo.");
});
test("erro na ferramenta vira {erro} para a IA, sem derrubar nem trocar de provedor", async()=>{
  const f=mock({gemini:[gCall("consultar_tarefas",{}),gText("desculpe")]});
  const r=await runAssistant(base(f,{execTool:async()=>{throw new Error("db")}}));assert.equal(r.provider,"gemini");assert.deepEqual(f.calls[1].body.contents[2].parts[0].functionResponse.response,{erro:"Falha ao executar a ferramenta."});
});
test("logs não vazam chaves", async()=>{
  const logs=[];const f=mock({gemini:resp(429,{}),groq:resp(503,{}),cloudflare:oText("x")});
  await runAssistant(base(f,{log:(m,x)=>logs.push(m+JSON.stringify(x||{}))}));
  const all=logs.join("|");for(const k of Object.values(KEYS))assert.ok(!all.includes(k));
});
test("index.ts: nenhuma escrita no banco; sem chaves hardcoded; frontend sem chaves", ()=>{
  const idx=readFileSync(new URL("./index.ts",import.meta.url),"utf8");
  assert.ok(!/\.(insert|update|delete|upsert)\(/.test(idx),"a função não pode gravar dados");
  const all=idx+readFileSync(new URL("./ai.ts",import.meta.url),"utf8");
  assert.ok(!/AIza[0-9A-Za-z_-]{20,}|gsk_[0-9A-Za-z]{20,}/.test(all));
});

test("Groq usa o modelo atual (gpt-oss-120b), nunca o descontinuado, e GROQ_MODEL sobrescreve", async()=>{
  const f=mock({gemini:resp(503,{}),groq:oText("ok")});await runAssistant(base(f));
  const m=f.calls.find(c=>c.p==="groq").body.model;assert.equal(m,"openai/gpt-oss-120b");assert.notEqual(m,"llama-3.3-70b-versatile");
  const f2=mock({gemini:resp(503,{}),groq:oText("ok")});await runAssistant(base(f2,{env:k=>k==="GROQ_MODEL"?"outro/modelo":KEYS[k]}));
  assert.equal(f2.calls.find(c=>c.p==="groq").body.model,"outro/modelo");
  assert.ok(!readFileSync(new URL("./ai.ts",import.meta.url),"utf8").match(/\|\|\s*"llama-3\.3-70b-versatile"/));
});
test("ordem de prioridade continua Gemini → Groq → Cloudflare", async()=>{
  const f=mock({gemini:resp(429,{}),groq:resp(429,{}),cloudflare:oText("x")});await runAssistant(base(f));assert.deepEqual(f.calls.map(c=>c.p),["gemini","groq","cloudflare"]);
});
test("tool calling com gpt-oss-120b no Groq: resposta com tool_calls é normalizada e continua", async()=>{
  const f=mock({gemini:resp(429,{}),groq:[oCall("consultar_tarefas",{status:"pendente"}),oText("ok")]});
  const r=await runAssistant(base(f,{execTool:async(n,a)=>({tarefas:[a.status]})}));assert.equal(r.text,"ok");assert.equal(r.provider,"groq");
});
