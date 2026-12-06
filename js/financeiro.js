import {sb} from "./supabase.js";
import {boot,$,esc,col,brl,toast,log,tzDateKey,fdate,svg} from "./shell.js";
import {openMenu,showHist} from "./menu.js";

const user = await boot();
if(!user) throw new Error("sem sessão");

const today = tzDateKey(new Date());
$("#f-mes").value = today.slice(0, 7);

let carteiras = [], cats = [], projs = [], movs = [], allMovs = [], limite = null, metas = [], compras = [], editMov = null;

// Navegação entre abas
document.querySelectorAll("#fin-tabs button").forEach(b => {
  b.onclick = () => {
    document.querySelectorAll("#fin-tabs button").forEach(x => x.classList.remove("on"));
    b.classList.add("on");
    ["movs","carteiras","metas","compras","graficos"].forEach(t => {
      $("#tab-" + t).hidden = b.dataset.t !== t;
    });
  };
});

async function loadAll(){
  const mes = $("#f-mes").value || today.slice(0, 7);
  $("#lbl-mes-lim").textContent = mes;
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
  const start6 = sixMonthsAgo.toISOString().slice(0, 7) + "-01";

  const [cRes, catRes, prRes, mRes, allRes, limRes, mtRes, cpRes] = await Promise.all([
    sb.from("carteiras").select("*").order("nome"),
    sb.from("categorias_item").select("*").in("escopo", ["geral","financeiro"]).order("nome"),
    sb.from("projetos").select("id,nome").neq("status","arquivado").order("nome"),
    sb.from("movimentacoes").select("*").gte("data_competencia", `${mes}-01`).lte("data_competencia", `${mes}-31`).order("data_competencia", {ascending:false}),
    sb.from("movimentacoes").select("id,tipo,valor,status,carteira_id,carteira_destino_id,data_competencia").gte("data_competencia", start6),
    sb.from("limites_financeiros").select("*").eq("mes_ano", mes).maybeSingle(),
    sb.from("metas_economia").select("*").order("created_at", {ascending:false}),
    sb.from("planejamento_compras").select("*").order("comprado").order("data_prevista")
  ]);

  carteiras = cRes.data || [];
  cats = catRes.data || [];
  projs = prRes.data || [];
  movs = mRes.data || [];
  allMovs = allRes.data || [];
  limite = limRes.data || null;
  metas = mtRes.data || [];
  compras = cpRes.data || [];

  populateSelects();
  renderResumo();
  renderMovs();
  renderCarteirasCats();
  renderLimiteMetas();
  renderCompras();
  renderGraficosRelatorio(mes);
}

function populateSelects(){
  const cOpts = carteiras.map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join("");
  $("#fm-cart").innerHTML = '<option value="">Todas as carteiras</option>' + cOpts;
  $("#m-cart").innerHTML = '<option value="">Sem carteira</option>' + cOpts;
  $("#m-cart-dest").innerHTML = '<option value="">Selecione destino</option>' + cOpts;
  $("#m-cat").innerHTML = '<option value="">Sem categoria</option>' + cats.map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join("");
  $("#m-proj").innerHTML = '<option value="">Sem projeto</option>' + projs.map(p => `<option value="${p.id}">${esc(p.nome)}</option>`).join("");
}

function calcSaldoCarteira(cart){
  let saldo = Number(cart.saldo_inicial || 0);
  for(const m of allMovs){
    if(m.status !== "pago") continue;
    if(m.carteira_id === cart.id){
      if(m.tipo === "receita") saldo += Number(m.valor);
      if(m.tipo === "despesa" || m.tipo === "transferencia") saldo -= Number(m.valor);
    }
    if(m.tipo === "transferencia" && m.carteira_destino_id === cart.id){
      saldo += Number(m.valor);
    }
  }
  return saldo;
}

function renderResumo(){
  const saldoTotal = carteiras.reduce((acc, c) => acc + calcSaldoCarteira(c), 0);
  const recMes = movs.filter(m => m.tipo === "receita" && m.status === "pago").reduce((a, b) => a + Number(b.valor), 0);
  const despMes = movs.filter(m => m.tipo === "despesa" && m.status === "pago").reduce((a, b) => a + Number(b.valor), 0);
  const pendMes = movs.filter(m => m.status === "pendente").reduce((a, b) => a + (b.tipo === "receita" ? Number(b.valor) : -Number(b.valor)), 0);

  $("#fin-saldo").textContent = brl(saldoTotal);
  $("#fin-rec").textContent = brl(recMes);
  $("#fin-desp").textContent = brl(despMes);
  $("#fin-pend").textContent = brl(pendMes);
}

function renderMovs(){
  const tp = $("#fm-tipo").value, st = $("#fm-status").value, ct = $("#fm-cart").value, onlyRec = $("#fm-rec").checked;
  const list = movs.filter(m => (!tp || m.tipo === tp) && (!st || m.status === st) && (!ct || m.carteira_id === ct) && (!onlyRec || m.recorrente));

  $("#lista-movs").innerHTML = list.length ? list.map(m => {
    const cat = cats.find(c => c.id === m.categoria_id);
    const cart = carteiras.find(c => c.id === m.carteira_id);
    const isDesp = m.tipo === "despesa";
    return `<div class="rowi">
      <button class="chkb" data-pay="${m.id}" title="Alternar Pago/Pendente">${m.status === "pago" ? "✓" : ""}</button>
      <div class="grow" data-edit-mov="${m.id}" style="cursor:pointer">
        <div>
          <b>${esc(m.descricao)}</b>
          ${cat ? `<span class="tag-pill" style="--tc:${col(cat.cor)}">${esc(cat.nome)}</span>` : ""}
          ${m.recorrente ? `<span class="badge">🔄 Recorrente</span>` : ""}
          ${m.parcela_total ? `<span class="badge">${m.parcela_atual}/${m.parcela_total}</span>` : ""}
        </div>
        <small>
          ${cart ? esc(cart.nome) + " · " : ""}
          Comp: ${fdate(m.data_competencia)}
          ${m.data_vencimento ? ` · Venc: ${fdate(m.data_vencimento)}` : ""}
          · <b>${m.status === "pago" ? "Pago" : "Pendente"}</b>
        </small>
      </div>
      <b style="color:${m.tipo === "receita" ? "var(--ok)" : isDesp ? "var(--er)" : "var(--tx)"}">
        ${m.tipo === "receita" ? "+" : isDesp ? "-" : "⇄"} ${brl(m.valor)}
      </b>
      <button class="kebab" data-mm="${m.id}" aria-label="Mais ações">${svg("dots")}</button>
    </div>`;
  }).join("") : '<p class="vazio">Nenhuma movimentação neste filtro.</p>';
}

$("#fm-tipo").onchange = $("#fm-status").onchange = $("#fm-cart").onchange = $("#fm-rec").onchange = renderMovs;
$("#f-mes").onchange = loadAll;

$("#lista-movs").onclick = async e => {
  const kb = e.target.closest("[data-mm]");
  if(kb) return menuMov(kb, movs.find(x => x.id === kb.dataset.mm));
  const payBtn = e.target.closest("[data-pay]");
  if(payBtn){
    const m = movs.find(x => x.id === payBtn.dataset.pay);
    const nextSt = m.status === "pago" ? "pendente" : "pago";
    await sb.from("movimentacoes").update({status: nextSt, data_pagamento: nextSt === "pago" ? today : null}).eq("id", m.id);
    log(user, "atualizar", "movimentacao", m.id, `Marcou "${m.descricao}" como ${nextSt}`);
    return loadAll();
  }
  const ed = e.target.closest("[data-edit-mov]");
  if(ed) openMovModal(movs.find(x => x.id === ed.dataset.editMov));
};

// Modal Movimentação
$("#m-tipo").onchange = e => { $("#lbl-cart-dest").hidden = e.target.value !== "transferencia"; };
$("#m-rec").onchange = e => { $("#row-rec").hidden = !e.target.checked; };

function openMovModal(m){
  editMov = m || null;
  $("#dm-t").textContent = m ? "Editar movimentação" : "Nova movimentação";
  $("#m-tipo").value = m?.tipo || "despesa";
  $("#m-status").value = m?.status || "pago";
  $("#m-desc").value = m?.descricao || "";
  $("#m-val").value = m?.valor || "";
  $("#m-comp").value = m?.data_competencia || today;
  $("#m-venc").value = m?.data_vencimento || today;
  $("#m-cart").value = m?.carteira_id || (carteiras[0]?.id || "");
  $("#m-cart-dest").value = m?.carteira_destino_id || "";
  $("#m-cat").value = m?.categoria_id || "";
  $("#m-proj").value = m?.projeto_id || "";
  $("#m-tags").value = (m?.tags || []).join(", ");
  $("#m-rec").checked = !!m?.recorrente;
  $("#lbl-cart-dest").hidden = $("#m-tipo").value !== "transferencia";
  $("#row-rec").hidden = !$("#m-rec").checked;
  $("#m-del").hidden = !m;
  $("#dlg-mov").showModal();
}

$("#btn-nova-mov").onclick = () => openMovModal();
$("#m-cancel").onclick = () => $("#dlg-mov").close();

$("#form-mov").onsubmit = async e => {
  e.preventDefault();
  const rec = $("#m-rec").checked;
  const reps = rec && !editMov ? Math.max(1, Number($("#m-reps").value || 1)) : 1;
  const baseComp = new Date($("#m-comp").value + "T12:00:00");
  const baseVenc = $("#m-venc").value ? new Date($("#m-venc").value + "T12:00:00") : null;
  const freq = $("#m-freq").value;
  const grupoId = rec ? crypto.randomUUID() : null;

  const rows = [];
  for(let i = 0; i < reps; i++){
    const dComp = new Date(baseComp);
    const dVenc = baseVenc ? new Date(baseVenc) : null;
    if(i > 0){
      if(freq === "mensal"){ dComp.setMonth(dComp.getMonth() + i); dVenc?.setMonth(dVenc.getMonth() + i); }
      if(freq === "semanal"){ dComp.setDate(dComp.getDate() + i * 7); dVenc?.setDate(dVenc.getDate() + i * 7); }
      if(freq === "anual"){ dComp.setFullYear(dComp.getFullYear() + i); dVenc?.setFullYear(dVenc.getFullYear() + i); }
    }
    rows.push({
      user_id: user.id,
      tipo: $("#m-tipo").value,
      status: i === 0 ? $("#m-status").value : "pendente",
      descricao: reps > 1 ? `${$("#m-desc").value.trim()} (${i+1}/${reps})` : $("#m-desc").value.trim(),
      valor: Number($("#m-val").value),
      data_competencia: dComp.toISOString().slice(0, 10),
      data_vencimento: dVenc ? dVenc.toISOString().slice(0, 10) : null,
      data_pagamento: (i === 0 && $("#m-status").value === "pago") ? today : null,
      carteira_id: $("#m-cart").value || null,
      carteira_destino_id: $("#m-tipo").value === "transferencia" ? ($("#m-cart-dest").value || null) : null,
      categoria_id: $("#m-cat").value || null,
      projeto_id: $("#m-proj").value || null,
      tags: $("#m-tags").value.split(",").map(s => s.trim()).filter(Boolean),
      recorrente: rec,
      frequencia: rec ? freq : null,
      recorrencia_grupo_id: grupoId,
      parcela_atual: reps > 1 ? i + 1 : null,
      parcela_total: reps > 1 ? reps : null
    });
  }

  const res = editMov
    ? await sb.from("movimentacoes").update(rows[0]).eq("id", editMov.id).select("id").single()
    : await sb.from("movimentacoes").insert(rows).select("id");

  if(res.error) return toast("Erro ao salvar movimentação: " + res.error.message, 1);
  log(user, editMov ? "atualizar" : "criar", "movimentacao", editMov?.id || res.data[0]?.id, `${editMov ? "Atualizou" : "Criou"} "${rows[0].descricao}"`);
  toast(reps > 1 ? `${reps} lançamentos recorrentes criados.` : "Movimentação salva.");
  $("#dlg-mov").close();
  loadAll();
};

$("#m-del").onclick = async () => {
  if(!confirm("Excluir esta movimentação?")) return;
  await sb.from("movimentacoes").delete().eq("id", editMov.id);
  log(user, "excluir", "movimentacao", editMov.id, `Excluiu "${editMov.descricao}"`);
  toast("Movimentação excluída.");
  $("#dlg-mov").close();
  loadAll();
};

// Carteiras & Categorias
function renderCarteirasCats(){
  $("#lista-carteiras").innerHTML = carteiras.length ? carteiras.map(c => `
    <div class="pcard">
      <h3><i class="dot" style="background:${col(c.cor)}"></i>${esc(c.nome)}</h3>
      <small>${esc(c.tipo.replace("_"," "))}</small>
      <div style="font-size:1.3rem;font-weight:600;margin-top:.5rem">${brl(calcSaldoCarteira(c))}</div>
    </div>
  `).join("") : '<p class="vazio">Nenhuma carteira cadastrada.</p>';

  $("#lista-cats").innerHTML = cats.length ? cats.map(c => `
    <div class="rowi">
      <i class="dot" style="background:${col(c.cor)}"></i>
      <div class="grow"><b>${esc(c.nome)}</b> <small>(${esc(c.escopo)})</small></div>
      <button class="btn red sm" data-del-cat="${c.id}">Excluir</button>
    </div>
  `).join("") : '<p class="vazio">Nenhuma categoria cadastrada.</p>';
}

$("#btn-nova-carteira").onclick = () => $("#dlg-cart").showModal();
$("#c-cancel").onclick = () => $("#dlg-cart").close();
$("#form-cart").onsubmit = async e => {
  e.preventDefault();
  const {error} = await sb.from("carteiras").insert({
    user_id: user.id,
    nome: $("#c-nome").value.trim(),
    tipo: $("#c-tipo").value,
    saldo_inicial: Number($("#c-saldo").value || 0),
    cor: $("#c-cor").value
  });
  if(error) return toast("Erro: " + error.message, 1);
  toast("Carteira criada.");
  $("#dlg-cart").close();
  loadAll();
};

$("#btn-nova-cat").onclick = async () => {
  const nome = prompt("Nome da categoria financeira:");
  if(!nome?.trim()) return;
  await sb.from("categorias_item").insert({user_id: user.id, escopo: "financeiro", nome: nome.trim(), cor: "#3D568F"});
  toast("Categoria criada.");
  loadAll();
};
$("#lista-cats").onclick = async e => {
  const btn = e.target.closest("[data-del-cat]");
  if(!btn) return;
  await sb.from("categorias_item").delete().eq("id", btn.dataset.delCat);
  loadAll();
};

// Limite Mensal & Metas de Economia
function renderLimiteMetas(){
  const despMes = movs.filter(m => m.tipo === "despesa" && m.status !== "cancelado").reduce((a, b) => a + Number(b.valor), 0);
  const limVal = Number(limite?.limite_geral || 0);
  $("#inp-limite").value = limVal || "";
  if(limVal > 0){
    const pct = Math.min(100, Math.round((despMes / limVal) * 100));
    const over = despMes > limVal;
    $("#limite-status").innerHTML = `
      <div class="prog" style="--c:${over ? "var(--er)" : "#3D568F"}"><i style="width:${pct}%"></i></div>
      <small>${brl(despMes)} gastos de ${brl(limVal)} (${pct}%) ${over ? "— ⚠️ Limite ultrapassado!" : ""}</small>`;
  } else {
    $("#limite-status").innerHTML = '<small>Nenhum limite definido para este mês.</small>';
  }

  $("#lista-metas").innerHTML = metas.length ? metas.map(mt => {
    const pct = Math.min(100, Math.round((Number(mt.valor_atual) / Number(mt.valor_alvo)) * 100));
    return `<div class="rowi">
      <div class="grow">
        <b>${esc(mt.nome)}</b>
        <div class="prog" style="--c:${col(mt.cor)}"><i style="width:${pct}%"></i></div>
        <small>${brl(mt.valor_atual)} de ${brl(mt.valor_alvo)} (${pct}%)${mt.prazo ? " · até " + fdate(mt.prazo) : ""}</small>
      </div>
      <button class="btn sm" data-aporte="${mt.id}">+ Aporte</button>
    </div>`;
  }).join("") : '<p class="vazio">Nenhuma meta de economia criada.</p>';
}

$("#form-limite").onsubmit = async e => {
  e.preventDefault();
  const mes = $("#f-mes").value;
  const val = Number($("#inp-limite").value);
  await sb.from("limites_financeiros").upsert({user_id: user.id, mes_ano: mes, limite_geral: val}, {onConflict: "user_id,mes_ano"});
  toast("Limite mensal salvo.");
  loadAll();
};

$("#btn-nova-meta").onclick = () => $("#dlg-meta").showModal();
$("#mt-cancel").onclick = () => $("#dlg-meta").close();
$("#form-meta").onsubmit = async e => {
  e.preventDefault();
  await sb.from("metas_economia").insert({
    user_id: user.id,
    nome: $("#mt-nome").value.trim(),
    valor_alvo: Number($("#mt-alvo").value),
    valor_atual: Number($("#mt-atual").value || 0),
    prazo: $("#mt-prazo").value || null
  });
  toast("Meta criada.");
  $("#dlg-meta").close();
  loadAll();
};

$("#lista-metas").onclick = async e => {
  const btn = e.target.closest("[data-aporte]");
  if(!btn) return;
  const mt = metas.find(x => x.id === btn.dataset.aporte);
  const addVal = Number(prompt(`Quanto deseja adicionar à meta "${mt.nome}"? (R$)`));
  if(!addVal || addVal <= 0) return;
  await sb.from("metas_economia").update({valor_atual: Number(mt.valor_atual) + addVal}).eq("id", mt.id);
  toast("Aporte registrado!");
  loadAll();
};

// Planejamento de Compras
function renderCompras(){
  const totalEst = compras.filter(c => !c.comprado).reduce((a, b) => a + Number(b.valor_estimado), 0);
  $("#lista-compras").innerHTML = `<p style="color:var(--mut)">Total planejado pendente: <b>${brl(totalEst)}</b></p>` +
    (compras.length ? compras.map(cp => `
      <div class="rowi${cp.comprado ? " done" : ""}">
        <button class="chkb" data-buy="${cp.id}">${cp.comprado ? "✓" : ""}</button>
        <div class="grow">
          <b>${esc(cp.item)}</b> · <span class="badge ${cp.prioridade}">${cp.prioridade}</span>
          <br><small>Estimado: ${brl(cp.valor_estimado)}${cp.data_prevista ? " · Previsto: " + fdate(cp.data_prevista) : ""}</small>
        </div>
        <button class="btn red sm" data-del-cp="${cp.id}">Excluir</button>
      </div>
    `).join("") : '<p class="vazio">Nenhum item no planejamento de compras.</p>');
}

$("#btn-nova-compra").onclick = () => $("#dlg-compra").showModal();
$("#cp-cancel").onclick = () => $("#dlg-compra").close();
$("#form-compra").onsubmit = async e => {
  e.preventDefault();
  await sb.from("planejamento_compras").insert({
    user_id: user.id,
    item: $("#cp-item").value.trim(),
    valor_estimado: Number($("#cp-val").value),
    prioridade: $("#cp-prio").value,
    data_prevista: $("#cp-data").value || null
  });
  toast("Compra adicionada ao planejamento.");
  $("#dlg-compra").close();
  loadAll();
};

$("#lista-compras").onclick = async e => {
  const buy = e.target.closest("[data-buy]");
  if(buy){
    const cp = compras.find(x => x.id === buy.dataset.buy);
    const next = !cp.comprado;
    await sb.from("planejamento_compras").update({comprado: next}).eq("id", cp.id);
    if(next && confirm(`Deseja lançar "${cp.item}" (${brl(cp.valor_estimado)}) automaticamente nas despesas do mês?`)){
      await sb.from("movimentacoes").insert({
        user_id: user.id, tipo: "despesa", status: "pago", descricao: cp.item,
        valor: cp.valor_estimado, data_competencia: today, data_pagamento: today,
        carteira_id: carteiras[0]?.id || null
      });
    }
    return loadAll();
  }
  const del = e.target.closest("[data-del-cp]");
  if(del){
    await sb.from("planejamento_compras").delete().eq("id", del.dataset.delCp);
    loadAll();
  }
};

// Gráficos SVG/CSS nativos & Relatório Mensal
function renderGraficosRelatorio(mes){
  // Gráfico 1: Despesas por categoria
  const byCat = {};
  movs.filter(m => m.tipo === "despesa").forEach(m => {
    const c = cats.find(x => x.id === m.categoria_id);
    const name = c ? c.nome : "Sem categoria";
    const color = c ? col(c.cor) : "#586284";
    if(!byCat[name]) byCat[name] = {val: 0, color};
    byCat[name].val += Number(m.valor);
  });
  const catEntries = Object.entries(byCat).sort((a, b) => b[1].val - a[1].val);
  const maxCat = catEntries[0]?.[1].val || 1;
  $("#chart-cats").innerHTML = catEntries.length ? catEntries.map(([name, o]) => `
    <div style="margin:.6rem 0">
      <div style="display:flex;justify-content:space-between;font-size:.85rem"><span>${esc(name)}</span><b>${brl(o.val)}</b></div>
      <div class="prog" style="--c:${o.color};height:10px"><i style="width:${Math.round(o.val/maxCat*100)}%"></i></div>
    </div>
  `).join("") : '<p class="vazio">Sem despesas no mês para exibir.</p>';

  // Gráfico 2: Últimos 6 meses
  const byMonth = {};
  allMovs.filter(m => m.status === "pago").forEach(m => {
    const k = m.data_competencia.slice(0, 7);
    if(!byMonth[k]) byMonth[k] = {rec: 0, desp: 0};
    if(m.tipo === "receita") byMonth[k].rec += Number(m.valor);
    if(m.tipo === "despesa") byMonth[k].desp += Number(m.valor);
  });
  const mKeys = Object.keys(byMonth).sort();
  const maxM = Math.max(1, ...mKeys.map(k => Math.max(byMonth[k].rec, byMonth[k].desp)));
  $("#chart-6m").innerHTML = mKeys.length ? mKeys.map(k => `
    <div style="margin:.65rem 0">
      <small><b>${k}</b> · Rec: ${brl(byMonth[k].rec)} | Desp: ${brl(byMonth[k].desp)}</small>
      <div class="prog" style="--c:var(--ok);height:7px;margin:.2rem 0"><i style="width:${Math.round(byMonth[k].rec/maxM*100)}%"></i></div>
      <div class="prog" style="--c:var(--er);height:7px;margin:0"><i style="width:${Math.round(byMonth[k].desp/maxM*100)}%"></i></div>
    </div>
  `).join("") : '<p class="vazio">Sem dados históricos suficientes.</p>';

  // Relatório consolidado
  const recT = movs.filter(m => m.tipo === "receita").reduce((a, b) => a + Number(b.valor), 0);
  const despT = movs.filter(m => m.tipo === "despesa").reduce((a, b) => a + Number(b.valor), 0);
  $("#rel-mensal").innerHTML = `
    <div class="rowi"><div class="grow">Total de lançamentos em ${mes}</div><b>${movs.length}</b></div>
    <div class="rowi"><div class="grow">Receitas totais (pagas + previstas)</div><b style="color:var(--ok)">${brl(recT)}</b></div>
    <div class="rowi"><div class="grow">Despesas totais (pagas + previstas)</div><b style="color:var(--er)">${brl(despT)}</b></div>
    <div class="rowi"><div class="grow">Resultado líquido previsto</div><b>${brl(recT - despT)}</b></div>`;
}

$("#btn-export-csv").onclick = () => {
  const mes = $("#f-mes").value;
  const header = "Data,Tipo,Descricao,Valor,Status,Vencimento\n";
  const body = movs.map(m => `${m.data_competencia},${m.tipo},"${m.descricao.replace(/"/g,'""')}",${m.valor},${m.status},${m.data_vencimento||""}`).join("\n");
  const blob = new Blob([header + body], {type: "text/csv;charset=utf-8;"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `financeiro-${mes}.csv`;
  a.click();
};

await loadAll();

function menuMov(k, m){
  if(!m) return;
  const it = (t, ic, fn, d) => ({t, ic, fn, danger: d}), pago = m.status === "pago";
  openMenu(k, [
    it("Editar movimentação", "edit", () => openMovModal(m)),
    it("Duplicar movimentação", "copy", async () => {
      const {error} = await sb.from("movimentacoes").insert({user_id: user.id, carteira_id: m.carteira_id, carteira_destino_id: m.carteira_destino_id, categoria_id: m.categoria_id, projeto_id: m.projeto_id, tipo: m.tipo, descricao: m.descricao + " (cópia)", valor: m.valor, data_competencia: m.data_competencia, data_vencimento: m.data_vencimento, status: "pendente", recorrente: false, tags: m.tags});
      if(error) return toast("Erro: " + error.message, 1);
      log(user, "criar", "movimentacao", m.id, `Duplicou "${m.descricao}"`); toast("Movimentação duplicada."); loadAll();
    }), "-",
    it(pago ? "Marcar como pendente" : (m.tipo === "receita" ? "Marcar como recebida" : "Marcar como paga"), "ok", async () => {
      const st = pago ? "pendente" : "pago";
      const {error} = await sb.from("movimentacoes").update({status: st, data_pagamento: pago ? null : today}).eq("id", m.id);
      if(error) return toast("Erro: " + error.message, 1);
      log(user, "atualizar", "movimentacao", m.id, `Marcou "${m.descricao}" como ${st}`); loadAll();
    }),
    it("Ver histórico", "hist", () => showHist("movimentacao", m.id, m.descricao)), "-",
    it("Excluir", "trash", () => { editMov = m; $("#m-del").click(); }, 1)
  ]);
}
