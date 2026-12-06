import {sb} from "./supabase.js";
import {boot,state,$,esc,col,fdt,fhm,brl,toast,tzDateKey,fromTzInputToIso,getTz} from "./shell.js";

const user = await boot();
if(!user) throw new Error("sem sessão");

const now = new Date();
const todayKey = tzDateKey(now);
const startToday = fromTzInputToIso(`${todayKey}T00:00`);
const endToday = fromTzInputToIso(`${todayKey}T23:59`);
const next7 = new Date(new Date(endToday).getTime() + 7 * 864e5).toISOString();
const past7 = new Date(now.getTime() - 7 * 864e5).toISOString();
const mesAtual = todayKey.slice(0, 7);

const nome = (state.perfil?.nome || user.user_metadata?.name || user.email).split(" ")[0];
const horaLocal = Number(new Intl.DateTimeFormat("en-US", {timeZone: getTz(), hour:"numeric", hour12:false}).format(now));
$("#hello").textContent = `${horaLocal < 12 ? "Bom dia" : horaLocal < 18 ? "Boa tarde" : "Boa noite"}, ${nome}`;
$("#data").textContent = now.toLocaleDateString("pt-BR", {timeZone: getTz(), weekday:"long", day:"numeric", month:"long"}) + ` · Fuso: ${getTz()}`;

function applyWidgets(){
  const enabled = state.prefs.painel_widgets || ["stats","hoje","proximos","tarefas","financeiro_resumo","habitos_hoje"];
  ["stats","hoje","proximos","tarefas","financeiro_resumo","habitos_hoje"].forEach(w => {
    const el = $("#w-" + w);
    if(el) el.hidden = !enabled.includes(w);
  });
}
applyWidgets();

$("#btn-personalizar").onclick = () => {
  const enabled = state.prefs.painel_widgets || [];
  document.querySelectorAll('#form-widgets input[name="w"]').forEach(cb => {
    cb.checked = enabled.includes(cb.value);
  });
  $("#dlg-widgets").showModal();
};
$("#cancel-w").onclick = () => $("#dlg-widgets").close();
$("#form-widgets").onsubmit = async e => {
  e.preventDefault();
  const chosen = [...document.querySelectorAll('#form-widgets input[name="w"]:checked')].map(cb => cb.value);
  state.prefs.painel_widgets = chosen;
  applyWidgets();
  await sb.from("preferencias").update({painel_widgets: chosen}).eq("user_id", user.id);
  toast("Layout do painel atualizado.");
  $("#dlg-widgets").close();
};

const C = "id,titulo,inicio,fim,dia_inteiro,cor";
const ABERTO = ["pendente", "em_andamento"];

const [h, p, t, c, pe, movs, habs, habRegs] = await Promise.all([
  sb.from("compromissos").select(C).lt("inicio", endToday).gt("fim", startToday).neq("status","cancelado").order("inicio"),
  sb.from("compromissos").select(C).gt("inicio", endToday).lt("inicio", next7).neq("status","cancelado").order("inicio").limit(5),
  sb.from("tarefas").select("id,titulo,prazo,prioridade").in("status", ABERTO).order("prazo", {ascending:true, nullsFirst:false}).limit(6),
  sb.from("tarefas").select("id", {count:"exact", head:true}).eq("status","concluida").gte("concluida_em", past7),
  sb.from("tarefas").select("id", {count:"exact", head:true}).in("status", ABERTO),
  sb.from("movimentacoes").select("tipo,valor,status,descricao,data_vencimento").gte("data_competencia", `${mesAtual}-01`).lte("data_competencia", `${mesAtual}-31`),
  sb.from("habitos").select("id,nome,cor").eq("ativo", true),
  sb.from("habitos_registros").select("habito_id,concluido").eq("data", todayKey)
]);

const ev = (l, e) => l?.length ? l.map(x => `<div class="rowi"><i class="dot" style="background:${col(x.cor)}"></i><div class="grow"><div>${esc(x.titulo)}</div><small>${x.dia_inteiro ? "Dia inteiro" : `${fhm(x.inicio)}–${fhm(x.fim)}`}</small></div></div>`).join("") : `<p class="vazio">${e}</p>`;

$("#hj").innerHTML = ev(h.data, "Nenhum compromisso hoje.");
$("#pr").innerHTML = ev(p.data, "Nada marcado nos próximos 7 dias.");
$("#tf").innerHTML = t.data?.length ? t.data.map(x => `<a class="rowi" style="color:inherit;text-decoration:none" href="tarefas.html"><div class="grow"><div>${esc(x.titulo)}</div><small class="${x.prazo && new Date(x.prazo) < now ? "late" : ""}">${x.prazo ? fdt(x.prazo) : "Sem prazo"}</small></div><span class="badge ${x.prioridade}">${x.prioridade}</span></a>`).join("") : '<p class="vazio">Nenhuma tarefa em aberto.</p>';

$("#s1").textContent = h.data?.length ?? "–";
$("#s2").textContent = pe.count ?? "–";
$("#s3").textContent = c.count ?? "–";
const totT = (c.count || 0) + (pe.count || 0), pct = totT ? Math.round((c.count || 0) / totT * 100) : 0;
$("#ring").style.setProperty("--pct", pct); $("#ring-t").textContent = pct + "%";

// Resumo financeiro
const mList = movs.data || [];
const rec = mList.filter(m => m.tipo === "receita" && m.status === "pago").reduce((a, b) => a + Number(b.valor), 0);
const desp = mList.filter(m => m.tipo === "despesa" && m.status === "pago").reduce((a, b) => a + Number(b.valor), 0);
const pend = mList.filter(m => m.status === "pendente").length;
$("#fin-res").innerHTML = `
  <div class="rowi"><div class="grow">Receitas pagas no mês</div><b style="color:var(--ok)">${brl(rec)}</b></div>
  <div class="rowi"><div class="grow">Despesas pagas no mês</div><b style="color:var(--er)">${brl(desp)}</b></div>
  <div class="rowi"><div class="grow">Saldo mensal líquido</div><b>${brl(rec - desp)}</b></div>
  <div class="rowi"><div class="grow">Contas pendentes</div><a href="financeiro.html" class="badge">${pend} pendente(s) →</a></div>`;

// Hábitos de hoje
const regSet = new Set((habRegs.data || []).filter(r => r.concluido).map(r => r.habito_id));
$("#hab-res").innerHTML = (habs.data && habs.data.length) ? habs.data.map(hb => {
  const done = regSet.has(hb.id);
  return `<div class="rowi${done ? " done" : ""}">
    <button class="chkb" data-hid="${hb.id}" aria-label="Marcar hábito">${done ? "✓" : ""}</button>
    <div class="grow"><i class="dot" style="background:${col(hb.cor)}"></i>${esc(hb.nome)}</div>
  </div>`;
}).join("") : '<p class="vazio">Nenhum hábito cadastrado. <a href="habitos.html">Criar hábito</a></p>';

$("#hab-res").onclick = async e => {
  const btn = e.target.closest("[data-hid]");
  if(!btn) return;
  const hid = btn.dataset.hid;
  const done = regSet.has(hid);
  if(done){
    await sb.from("habitos_registros").delete().eq("habito_id", hid).eq("data", todayKey);
    regSet.delete(hid);
  } else {
    await sb.from("habitos_registros").upsert({user_id: user.id, habito_id: hid, data: todayKey, concluido: true}, {onConflict: "habito_id,data"});
    regSet.add(hid);
  }
  btn.closest(".rowi").classList.toggle("done", !done);
  btn.textContent = !done ? "✓" : "";
};
