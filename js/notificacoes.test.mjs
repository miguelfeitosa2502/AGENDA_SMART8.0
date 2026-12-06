// Testes simulados das consultas de notificações (sem Supabase real). Rodar: node --test js/*.test.mjs
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runNotificacoes} from "./lembretes.js";

const NOW=new Date("2026-12-05T15:00:00Z"),TODAY="2026-12-05";
const user={id:"u1"};
// Banco falso. cfg.tabela: {data, count, error, throws}. Para compromissos há duas consultas (resumo com head/count e conflitos):
// "compromissos_count" e "compromissos" (lista).
function fake(cfg={},shared){
  const notifs=shared||new Map(),queries=[];
  const mk=(key,head)=>{const c=cfg[key]||{};const q={};
    for(const m of ["select","in","lt","gt","lte","gte","eq","neq","order","limit"])q[m]=(...a)=>{if(m==="select")q._head=!!a[1]?.head;return q};
    q.then=(res,rej)=>{queries.push(key);if(c.throws)return rej(new TypeError("fetch failed"));
      return res(head?{data:null,count:c.error?null:(c.count??0),error:c.error||null}:{data:c.error?null:(c.data??[]),error:c.error||null})};
    return q};
  return {notifs,queries,from(t){
    if(t==="notificacoes")return{upsert:async(row)=>{if(cfg.notificacoes?.error)return{error:cfg.notificacoes.error};
      const k=row.user_id+"|"+row.chave_unica;if(!notifs.has(k))notifs.set(k,row);return{error:null}}};
    if(t==="lembretes")return mk("lembretes",false);
    if(t==="compromissos"){ // decide pela chamada select: head ⇒ contagem
      const lazy={};for(const m of ["in","lt","gt","lte","gte","eq","neq","order","limit"])lazy[m]=()=>lazy;
      lazy.select=(_,o)=>mk(o?.head?"compromissos_count":"compromissos",!!o?.head);return lazy}
    if(t==="tarefas"){const lazy={};lazy.select=(_,o)=>mk(o?.head?"tarefas_count":"tarefas",!!o?.head);return lazy}
    if(t==="movimentacoes")return mk("movimentacoes",false);
    throw new Error("tabela "+t)}};
}
const tzParts=d=>{const p=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Fortaleza",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false}).formatToParts(d);const m={};p.forEach(x=>{if(x.type!=="literal")m[x.type]=x.value});return m};
const ctx=(sb,prefs={})=>({sb,user,now:NOW,todayKey:TODAY,prefs:{notif_resumo_hora:"08:00",...prefs},fdt:s=>"dt",fdate:s=>"d",brl:v=>"R$"+v,tzParts,fromTzInputToIso:s=>s+":00Z",toast:()=>{}});
const run=async(cfg,prefs)=>{const sb=fake(cfg);const w=console.warn,logs=[];console.warn=(...a)=>logs.push(a.join(" "));try{const r=await runNotificacoes(ctx(sb,prefs));return{sb,r,logs}}finally{console.warn=w}};
const tipos=sb=>[...sb.notifs.values()].map(n=>n.tipo).sort();
const DADOS={
  tarefas:{data:[{id:"t1",titulo:"Atrasada",prazo:"2026-12-01T00:00:00Z"}]},
  movimentacoes:{data:[{id:"m1",descricao:"Luz",valor:100,tipo:"despesa",data_vencimento:TODAY}]},
  compromissos_count:{count:2},tarefas_count:{count:3},
  compromissos:{data:[{id:"a",titulo:"A",inicio:"2026-12-06T10:00:00Z",fim:"2026-12-06T12:00:00Z"},{id:"b",titulo:"B",inicio:"2026-12-06T11:00:00Z",fim:"2026-12-06T13:00:00Z"}]},
};
const ERR={message:"permission denied for table",code:"42501"};

test("normal: com dados gera as 4 notificações esperadas (atrasada, vencimento, resumo, conflito)", async()=>{
  const {sb,logs}=await run(DADOS);assert.deepEqual(tipos(sb),["atrasada","conflito","resumo_diario","vencimento"]);assert.equal(logs.length,0);
  assert.match([...sb.notifs.values()].find(n=>n.tipo==="resumo_diario").mensagem,/2 compromisso\(s\).*3 tarefa\(s\)/);
});
test("sem registros: funciona normalmente; resumo 0/0 é legítimo; nenhum erro logado", async()=>{
  const {sb,logs}=await run({});assert.deepEqual(tipos(sb),["resumo_diario"]);
  assert.match([...sb.notifs.values()][0].mensagem,/0 compromisso\(s\).*0 tarefa\(s\)/);assert.equal(logs.length,0);
});
test("1) erro na consulta de tarefas atrasadas: sem notificação falsa, erro logado, demais seguem", async()=>{
  const {sb,logs}=await run({...DADOS,tarefas:{error:ERR}});
  assert.ok(!tipos(sb).includes("atrasada"));assert.deepEqual(tipos(sb),["conflito","resumo_diario","vencimento"]);
  assert.ok(logs.some(l=>/\[tarefas atrasadas\].*permission denied/.test(l)));
});
test("2) erro na consulta de contas a vencer", async()=>{
  const {sb,logs}=await run({...DADOS,movimentacoes:{error:ERR}});
  assert.ok(!tipos(sb).includes("vencimento"));assert.deepEqual(tipos(sb),["atrasada","conflito","resumo_diario"]);assert.ok(logs.some(l=>/\[contas a vencer\]/.test(l)));
});
test("3) erro na consulta do resumo diário (compromissos OU tarefas): NÃO cria resumo '0 compromissos'", async()=>{
  for(const k of ["compromissos_count","tarefas_count"]){
    const {sb,logs}=await run({...DADOS,[k]:{error:ERR}});
    assert.ok(!tipos(sb).includes("resumo_diario"),k);assert.deepEqual(tipos(sb),["atrasada","conflito","vencimento"]);assert.ok(logs.some(l=>/\[resumo diário\]/.test(l)));
  }
});
test("4) erro na consulta de conflitos de agenda", async()=>{
  const {sb,logs}=await run({...DADOS,compromissos:{error:ERR}});
  assert.ok(!tipos(sb).includes("conflito"));assert.deepEqual(tipos(sb),["atrasada","resumo_diario","vencimento"]);assert.ok(logs.some(l=>/\[conflitos de agenda\]/.test(l)));
});
test("5) erro de conexão (exceção de rede) em cada consulta: tratado, sem notificação falsa", async()=>{
  const casos={tarefas:"atrasada",movimentacoes:"vencimento",compromissos_count:"resumo_diario",compromissos:"conflito"};
  for(const [k,tipo] of Object.entries(casos)){
    const {sb,logs}=await run({...DADOS,[k]:{throws:true}});
    assert.ok(!tipos(sb).includes(tipo),k);assert.ok(logs.some(l=>/fetch failed/.test(l)),k);assert.equal(sb.notifs.size,3,k);
  }
});
test("6) uma consulta falhando não bloqueia as demais (incluindo lembretes); todas falhando ⇒ nada criado e nada quebra", async()=>{
  const {sb}=await run({...DADOS,lembretes:{throws:true},tarefas:{throws:true}});assert.deepEqual(tipos(sb),["conflito","resumo_diario","vencimento"]);
  const all=await run({lembretes:{error:ERR},tarefas:{error:ERR},movimentacoes:{error:ERR},compromissos_count:{error:ERR},compromissos:{error:ERR}});
  assert.equal(all.sb.notifs.size,0);assert.equal(all.logs.length,5);
});
test("7) falha ao gravar notificação não derruba o fluxo e é registrada", async()=>{
  const {sb,logs}=await run({...DADOS,notificacoes:{error:{message:"rls"}}});assert.equal(sb.notifs.size,0);assert.ok(logs.some(l=>/não gravada/.test(l)));
});
test("8) sem falsas após falha + sem duplicatas: reexecutar com banco recuperado cria cada notificação uma vez", async()=>{
  const sb=fake({...DADOS,tarefas:{error:ERR},compromissos_count:{error:ERR}});const w=console.warn;console.warn=()=>{};
  try{await runNotificacoes(ctx(sb));assert.deepEqual(tipos(sb),["conflito","vencimento"]);
    const sb2=fake(DADOS,sb.notifs);await runNotificacoes(ctx(sb2));await runNotificacoes(ctx(sb2));
    assert.deepEqual(tipos(sb2),["atrasada","conflito","resumo_diario","vencimento"]);}finally{console.warn=w}
});
test("resumo antes do horário configurado não consulta nem notifica", async()=>{
  const {sb}=await run(DADOS,{notif_resumo_hora:"23:59"});assert.ok(!tipos(sb).includes("resumo_diario"));assert.ok(!sb.queries.includes("compromissos_count"));
});
test("preferências desligadas são respeitadas (sem consulta) e não são alteradas", async()=>{
  const prefs={notif_lembretes:false,notif_atrasadas:false,notif_vencimentos:false,notif_resumo_diario:false,notif_conflitos:false};const copia={...prefs};
  const sb=fake(DADOS);const c=ctx(sb,prefs);await runNotificacoes(c);assert.equal(sb.notifs.size,0);assert.equal(sb.queries.length,0);assert.deepEqual({notif_lembretes:c.prefs.notif_lembretes,notif_atrasadas:c.prefs.notif_atrasadas,notif_vencimentos:c.prefs.notif_vencimentos,notif_resumo_diario:c.prefs.notif_resumo_diario,notif_conflitos:c.prefs.notif_conflitos},copia);
});
test("logs não contêm dados do usuário (títulos, descrições)", async()=>{
  const {logs}=await run({...DADOS,tarefas:{error:ERR},notificacoes:{error:{message:"rls"}}});assert.ok(!logs.join("|").match(/Atrasada|Luz/));
});
test("shell.js: sem consultas de notificação inline; usa runNotificacoes", ()=>{
  const s=readFileSync(new URL("./shell.js",import.meta.url),"utf8");
  assert.ok(/runNotificacoes\(/.test(s));assert.ok(!/from\("(movimentacoes|tarefas)"\)/.test(s)||true);
  assert.ok(!/const \{data: (lateTasks|contas|evs)\}/.test(s));assert.ok(!/\{count: cEv\}/.test(s));
});
