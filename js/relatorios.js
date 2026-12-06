import {sb} from "./supabase.js";
import {boot,$,esc,col,brl} from "./shell.js";

const user = await boot();
if(!user) throw new Error("sem sessão");

async function load(){
  const dias = Number($("#rel-periodo").value || 30);
  const since = new Date(Date.now() - dias * 864e5).toISOString();
  const sinceDate = since.slice(0, 10);

  const [evRes, tfRes, pjRes, mvRes, hbRes] = await Promise.all([
    sb.from("compromissos").select("id,status,projeto_id").gte("inicio", since),
    sb.from("tarefas").select("id,status,projeto_id,prioridade").gte("created_at", since),
    sb.from("projetos").select("id,nome,status,cor"),
    sb.from("movimentacoes").select("tipo,valor,status,projeto_id").gte("data_competencia", sinceDate),
    sb.from("habitos_registros").select("id").eq("concluido", true).gte("data", sinceDate)
  ]);

  const evs = evRes.data || [], tfs = tfRes.data || [], pjs = pjRes.data || [], mvs = mvRes.data || [], hbs = hbRes.data || [];
  const tfDone = tfs.filter(t => t.status === "concluida").length;
  const evDone = evs.filter(e => e.status === "concluido").length;
  const rec = mvs.filter(m => m.tipo === "receita" && m.status === "pago").reduce((a, b) => a + Number(b.valor), 0);
  const desp = mvs.filter(m => m.tipo === "despesa" && m.status === "pago").reduce((a, b) => a + Number(b.valor), 0);

  $("#rel-kpis").innerHTML = `
    <div><b>${evs.length}</b><span>Compromissos (${evDone} concluídos)</span></div>
    <div><b>${tfDone}/${tfs.length}</b><span>Tarefas concluídas</span></div>
    <div><b>${hbs.length}</b><span>Check-ins de hábitos</span></div>
    <div><b>${brl(rec - desp)}</b><span>Saldo líquido no período</span></div>`;

  $("#rel-projetos").innerHTML = pjs.length ? pjs.map(p => {
    const pt = tfs.filter(t => t.projeto_id === p.id);
    const ptDone = pt.filter(t => t.status === "concluida").length;
    const pGasto = mvs.filter(m => m.projeto_id === p.id && m.tipo === "despesa").reduce((a, b) => a + Number(b.valor), 0);
    return `<div class="rowi">
      <i class="dot" style="background:${col(p.cor)}"></i>
      <div class="grow"><b>${esc(p.nome)}</b><br><small>Tarefas: ${ptDone}/${pt.length} · Despesas vinculadas: ${brl(pGasto)}</small></div>
      <span class="badge">${esc(p.status)}</span>
    </div>`;
  }).join("") : '<p class="vazio">Sem projetos para exibir.</p>';

  $("#rel-fin").innerHTML = `
    <div class="rowi"><div class="grow">Receitas realizadas</div><b style="color:var(--ok)">${brl(rec)}</b></div>
    <div class="rowi"><div class="grow">Despesas realizadas</div><b style="color:var(--er)">${brl(desp)}</b></div>
    <div class="rowi"><div class="grow">Resultado líquido</div><b>${brl(rec - desp)}</b></div>`;
}

$("#rel-periodo").onchange = load;
await load();
