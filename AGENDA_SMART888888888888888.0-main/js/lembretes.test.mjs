// Testes simulados (sem Supabase real). Rodar: node --test js/lembretes.test.mjs
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {saveNotif,dispararLembretes,LEMBRETE_STATUS,CANAL_APP} from "./lembretes.js";

const PERMITIDOS=["pendente","enviado","cancelado","falhou"],updates=[];
const user={id:"u1"},now=new Date("2026-12-05T12:00:00Z"),fdt=s=>"data";
// Supabase falso: guarda notificações por (user_id,chave_unica), aplica ignoreDuplicates e permite injetar erros.
function fakeSb({lembretes,upsertError=null,updateError=null,selectError=null,updateRows=null}={}){
  const notifs=new Map(),log=[],L=lembretes.map(x=>({...x}));
  return {notifs,L,log,from(t){
    if(t==="notificacoes")return{upsert:async(row,opts)=>{log.push("upsert");if(upsertError)return{error:upsertError};
      const k=row.user_id+"|"+row.chave_unica;if(!notifs.has(k))notifs.set(k,row);else if(!opts?.ignoreDuplicates)notifs.set(k,row);return{error:null}}};
    if(t==="lembretes"){const st={f:{}};const q={select(){if(st.upd)return q;return q},eq(k,v){st.f[k]=v;return q},lte(){return q},
      update(v){st.upd=v;return q},
      then(res){ // await no builder
        if(st.upd){log.push("update");if(updateError)return res({data:null,error:updateError});
          if(!PERMITIDOS.includes(st.upd.status))return res({data:null,error:{code:"23514",message:'new row for relation "lembretes" violates check constraint "lembretes_status_check"'}});
          updates.push(st.upd.status);
          const hit=L.filter(match);if(updateRows!==null)return res({data:updateRows,error:null});
          hit.forEach(x=>Object.assign(x,st.upd));return res({data:hit.map(x=>({id:x.id})),error:null});}
        log.push("select");if(selectError)return res({data:null,error:selectError});return res({data:L.filter(match),error:null});}};const match=x=>Object.entries(st.f).every(([k,v])=>x[k]===v);return q;}
    throw new Error("tabela "+t);}};
}
const rem=(id,extra={})=>({id,titulo:"R"+id,status:"pendente",canal:"app",disparar_em:"2026-12-05T10:00:00Z",compromisso_id:null,...extra});
const run=(sb)=>{const toasts=[];return dispararLembretes({sb,user,now,fdt,toast:m=>toasts.push(m)}).then(r=>({...r,toasts}))};
const silent=async f=>{const w=console.warn;const out=[];console.warn=(...a)=>out.push(a.join(" "));try{return [await f(),out]}finally{console.warn=w}};

test("sucesso: salva notificação ANTES, depois marca enviado e avisa uma vez", async()=>{
  const sb=fakeSb({lembretes:[rem(1)]});const r=await run(sb);
  assert.deepEqual(sb.log,["select","upsert","update"]);assert.equal(sb.notifs.size,1);assert.equal(sb.L[0].status,"enviado");assert.equal(r.toasts.length,1);assert.equal(r.disparados,1);
});
test("falha ao gravar notificação ⇒ lembrete continua pendente, sem update e sem toast", async()=>{
  const sb=fakeSb({lembretes:[rem(1)],upsertError:{message:"rls"}});const [r,w]=await silent(()=>run(sb));
  assert.equal(sb.L[0].status,"pendente");assert.ok(!sb.log.includes("update"));assert.equal(r.toasts.length,0);assert.equal(r.falhas,1);assert.ok(w.some(x=>/não gravada/.test(x)));
});
test("exceção de rede na gravação também não marca como enviado", async()=>{
  const sb=fakeSb({lembretes:[rem(1)]});sb.from=(o=>t=>t==="notificacoes"?{upsert:async()=>{throw new Error("net")}}:o(t))(sb.from);
  const [r]=await silent(()=>run(sb));assert.equal(sb.L[0].status,"pendente");assert.equal(r.toasts.length,0);
});
test("falha ao marcar enviado ⇒ erro tratado, sem toast; próxima abertura não duplica notificação", async()=>{
  const sb=fakeSb({lembretes:[rem(1)],updateError:{message:"check constraint"}});
  const [r1,w]=await silent(()=>run(sb));assert.equal(r1.toasts.length,0);assert.equal(r1.falhas,1);assert.ok(w.some(x=>/marcado como enviado/.test(x)));assert.equal(sb.notifs.size,1);
  const [r2]=await silent(()=>run(sb));assert.equal(sb.notifs.size,1,"sem duplicata");assert.equal(r2.toasts.length,0);
});
test("recuperação: erro transitório no update; na tentativa seguinte dispara 1 notificação e 1 toast", async()=>{
  const sb=fakeSb({lembretes:[rem(1)],updateError:{message:"x"}});await silent(()=>run(sb));
  const sb2=fakeSb({lembretes:sb.L});sb2.notifs=sb.notifs; // mesmo banco, update agora funciona
  const r=await run(sb2);assert.equal(sb2.L[0].status,"enviado");assert.equal(sb2.notifs.size,1);assert.equal(r.toasts.length,1);
});
test("sem duplicatas: executar duas vezes gera uma notificação e um toast", async()=>{
  const sb=fakeSb({lembretes:[rem(1)]});const a=await run(sb),b=await run(sb);
  assert.equal(sb.notifs.size,1);assert.equal(a.toasts.length+b.toasts.length,1);
});
test("outra aba já disparou (update sem linhas) ⇒ sem toast duplicado", async()=>{
  const sb=fakeSb({lembretes:[rem(1)],updateRows:[]});const r=await run(sb);assert.equal(r.toasts.length,0);assert.equal(sb.notifs.size,1);
});
test("erro ao ler lembretes é tratado (não ignorado) e nada é gravado", async()=>{
  const sb=fakeSb({lembretes:[rem(1)],selectError:{message:"boom"}});const [r,w]=await silent(()=>run(sb));
  assert.equal(r.falhas,1);assert.equal(sb.notifs.size,0);assert.ok(w.some(x=>/ler lembretes/.test(x)));
});
test("vários lembretes: falha em um não impede os outros", async()=>{
  const sb=fakeSb({lembretes:[rem(1),rem(2)]});const orig=sb.from;let n=0;
  sb.from=t=>t==="notificacoes"?{upsert:async(row,o)=>(++n===1?{error:{message:"x"}}:orig(t).upsert(row,o))}:orig(t);
  const [r]=await silent(()=>run(sb));assert.equal(r.disparados,1);assert.equal(sb.L[0].status,"pendente");assert.equal(sb.L[1].status,"enviado");
});
test("saveNotif usa upsert idempotente (onConflict user_id,chave_unica + ignoreDuplicates)", async()=>{
  let seen;const sb={from:()=>({upsert:async(r,o)=>{seen=o;return{error:null}}})};assert.equal(await saveNotif(sb,{a:1}),true);
  assert.deepEqual(seen,{onConflict:"user_id,chave_unica",ignoreDuplicates:true});
});
test("shell.js: todas as gravações de notificação passam por saveNotif (nenhum upsert direto sem checagem)", ()=>{
  const s=readFileSync(new URL("./shell.js",import.meta.url),"utf8");
  assert.ok(!/from\("notificacoes"\)\.upsert/.test(s));assert.ok(/runNotificacoes\(/.test(s));assert.ok(!/disparado/.test(s));
});

test("status usados existem no CHECK do banco (pendente/enviado/cancelado/falhou); atualização usa somente 'enviado'", async()=>{
  assert.deepEqual(Object.values(LEMBRETE_STATUS).sort(),[...PERMITIDOS].sort());
  updates.length=0;const sb=fakeSb({lembretes:[rem(1),rem(2)]});await run(sb);
  assert.deepEqual(updates,["enviado","enviado"]);assert.ok(sb.L.every(x=>PERMITIDOS.includes(x.status)));
});
test("a leitura filtra por 'pendente' (lembrete já enviado não é reprocessado nem notifica de novo)", async()=>{
  const sb=fakeSb({lembretes:[rem(1,{status:"enviado"}),rem(2,{status:"cancelado"}),rem(3,{status:"falhou"}),rem(4)]});const r=await run(sb);
  assert.equal(sb.notifs.size,1);assert.equal(r.toasts.length,1);assert.equal(sb.L[0].status,"enviado");assert.equal(sb.L[1].status,"cancelado");assert.equal(sb.L[2].status,"falhou");
});
test("rejeição de status inválido pelo banco simulada: 'disparado' é recusado e o lembrete segue pendente", async()=>{
  const sb=fakeSb({lembretes:[rem(1)]});const res=await sb.from("lembretes").update({status:"disparado"}).eq("id",1).eq("status","pendente").select("id");
  assert.equal(res.error?.code,"23514");assert.match(res.error.message,/lembretes_status_check/);assert.equal(sb.L[0].status,"pendente");
});
test("se o banco recusar o status (CHECK), erro é tratado, lembrete continua pendente, sem toast e sem notificação duplicada no retry", async()=>{
  const sb=fakeSb({lembretes:[rem(1)],updateError:{code:"23514",message:'violates check constraint "lembretes_status_check"'}});
  const [r1,w]=await silent(()=>run(sb));assert.equal(sb.L[0].status,"pendente");assert.equal(r1.toasts.length,0);assert.ok(w.some(x=>/lembretes_status_check/.test(x)));
  await silent(()=>run(sb));assert.equal(sb.notifs.size,1);
});
test("nenhum arquivo do app usa o status inexistente 'disparado'", ()=>{
  for(const f of ["lembretes.js","shell.js","app.js","tarefas.js","configuracoes.js"]){
    const c=readFileSync(new URL("./"+f,import.meta.url),"utf8");assert.ok(!/status["']?\s*[:,)]\s*["']disparado/.test(c)&&!/["']disparado["']/.test(c),f);}
});

test("canal: lembretes 'app' pendentes são processados normalmente", async()=>{
  const sb=fakeSb({lembretes:[rem(1),rem(2)]});const r=await run(sb);
  assert.equal(r.disparados,2);assert.equal(r.toasts.length,2);assert.equal(sb.notifs.size,2);assert.ok(sb.L.every(x=>x.status==="enviado"));
});
test("canal: lembretes 'email' pendentes NUNCA são processados pelo navegador (sem notificação, sem toast)", async()=>{
  const sb=fakeSb({lembretes:[rem(1,{canal:"email"}),rem(2,{canal:"email"})]});const r=await run(sb);
  assert.equal(r.disparados,0);assert.equal(r.toasts.length,0);assert.equal(sb.notifs.size,0);assert.ok(!sb.log.includes("upsert"));assert.ok(!sb.log.includes("update"));
});
test("canal: o navegador não altera o status dos lembretes de e-mail (mistura app + email)", async()=>{
  const sb=fakeSb({lembretes:[rem(1),rem(2,{canal:"email"}),rem(3,{canal:"email",disparar_em:"2020-01-01T00:00:00Z"}),rem(4,{canal:null})]});await run(sb);
  assert.equal(sb.L[0].status,"enviado");assert.equal(sb.L[1].status,"pendente");assert.equal(sb.L[2].status,"pendente");assert.equal(sb.L[3].status,"pendente");
  assert.deepEqual([...sb.notifs.values()].map(n=>n.chave_unica),["lembrete_1"]);
});
test("canal: a consulta usa canal='app' e a atualização também restringe ao canal 'app'", async()=>{
  const eqs=[];const sb=fakeSb({lembretes:[rem(1)]});const orig=sb.from;
  sb.from=t=>{const q=orig(t);if(t!=="lembretes")return q;const e=q.eq;q.eq=(k,v)=>{eqs.push([k,v]);return e(k,v)};return q};await run(sb);
  assert.equal(CANAL_APP,"app");assert.ok(eqs.filter(([k,v])=>k==="canal"&&v==="app").length>=2);assert.ok(!eqs.some(([k,v])=>k==="canal"&&v!=="app"));
});
test("canal: lembrete de e-mail concorrente (mudou para outro canal) não é alterado pela atualização", async()=>{
  const sb=fakeSb({lembretes:[rem(1,{canal:"email"})]});const r=await sb.from("lembretes").update({status:"enviado"}).eq("id",1).eq("status","pendente").eq("canal","app").select("id");
  assert.deepEqual(r.data,[]);assert.equal(sb.L[0].status,"pendente");
});
test("app.js e tarefas.js criam lembretes com canal:'app' e só apagam pendentes do canal 'app'", ()=>{
  for(const f of ["app.js","tarefas.js"]){const c=readFileSync(new URL("./"+f,import.meta.url),"utf8");
    const ins=c.match(/from\("lembretes"\)\.insert\(\{[^}]*\}\)/g)||[];assert.equal(ins.length,1,f);assert.ok(/canal:\s*"app"/.test(ins[0]),f);
    const del=c.match(/from\("lembretes"\)\.delete\(\)[^;]*;/g)||[];assert.equal(del.length,1,f);assert.ok(/\.eq\("canal","app"\)/.test(del[0]),f);}
});
