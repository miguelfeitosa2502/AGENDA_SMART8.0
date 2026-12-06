import {sb} from "./supabase.js";
import {boot,$,esc,col,toast,log,fdt,tzDateKey} from "./shell.js";

const user = await boot();
if(!user) throw new Error("sem sessão");

// Tabs
document.querySelectorAll("#prod-tabs button").forEach(b => {
  b.onclick = () => {
    document.querySelectorAll("#prod-tabs button").forEach(x => x.classList.remove("on"));
    b.classList.add("on");
    ["kanban","pomodoro","notas","taxonomia","stats"].forEach(t => {
      $("#tab-" + t).hidden = b.dataset.t !== t;
    });
  };
});

let tasks = [], notes = [], cats = [], tags = [], pomos = [];

async function loadAll(){
  const [tRes, nRes, cRes, tgRes, pRes] = await Promise.all([
    sb.from("tarefas").select("*").neq("status","cancelada").order("ordem_kanban").order("created_at",{ascending:false}),
    sb.from("notas_rapidas").select("*").order("fixada",{ascending:false}).order("updated_at",{ascending:false}),
    sb.from("categorias_item").select("*").order("nome"),
    sb.from("tags").select("*").order("nome"),
    sb.from("pomodoro_sessoes").select("*").order("concluida_em",{ascending:false}).limit(15)
  ]);
  tasks = tRes.data || [];
  notes = nRes.data || [];
  cats = cRes.data || [];
  tags = tgRes.data || [];
  pomos = pRes.data || [];

  renderKanban();
  renderPomodoroList();
  renderNotas();
  renderTaxonomia();
  renderStats();
}

// 1. KANBAN
function renderKanban(){
  ["pendente","em_andamento","concluida"].forEach(st => {
    const list = tasks.filter(t => t.status === st);
    $("#cnt-" + st).textContent = list.length;
    $("#k-" + st).innerHTML = list.map(t => `
      <div class="kcard" draggable="true" data-tid="${t.id}">
        <div style="display:flex;justify-content:space-between;gap:.4rem">
          <b>${esc(t.titulo)}</b>
          <span class="badge ${t.prioridade}">${t.prioridade}</span>
        </div>
        ${t.descricao ? `<small style="display:block;margin-top:.25rem">${esc(t.descricao)}</small>` : ""}
        <div style="margin-top:.35rem">${(t.tags||[]).map(tg => `<span class="tag-pill">#${esc(tg)}</span>`).join("")}</div>
      </div>
    `).join("") || '<p class="vazio" style="font-size:.82rem">Arraste tarefas para cá</p>';
  });
}

let dragTid = null;
document.addEventListener("dragstart", e => {
  const card = e.target.closest("[data-tid]");
  if(card) dragTid = card.dataset.tid;
});
document.querySelectorAll(".kanban-col").forEach(colEl => {
  colEl.ondragover = e => { if(dragTid){ e.preventDefault(); colEl.classList.add("over"); } };
  colEl.ondragleave = () => colEl.classList.remove("over");
  colEl.ondrop = async e => {
    e.preventDefault();
    colEl.classList.remove("over");
    if(!dragTid) return;
    const newStatus = colEl.dataset.status;
    const tid = dragTid;
    dragTid = null;
    await sb.from("tarefas").update({
      status: newStatus,
      concluida_em: newStatus === "concluida" ? new Date().toISOString() : null
    }).eq("id", tid);
    log(user, "atualizar", "tarefa", tid, `Moveu tarefa no Kanban para ${newStatus}`);
    loadAll();
  };
});

// 2. POMODORO
let pomoMode = "foco", pomoDuration = 25, pomoRemaining = 25 * 60, pomoTimer = null;
function updatePomoUi(){
  const m = String(Math.floor(pomoRemaining / 60)).padStart(2, "0");
  const s = String(pomoRemaining % 60).padStart(2, "0");
  $("#pomo-display").textContent = `${m}:${s}`;
}
document.querySelectorAll("[data-pomo-mode]").forEach(btn => {
  btn.onclick = () => {
    clearInterval(pomoTimer); pomoTimer = null;
    document.querySelectorAll("[data-pomo-mode]").forEach(b => b.classList.remove("on"));
    btn.classList.add("on");
    pomoMode = btn.dataset.pomoMode;
    pomoDuration = Number(btn.dataset.min);
    pomoRemaining = pomoDuration * 60;
    updatePomoUi();
  };
});
$("#pomo-start").onclick = () => {
  if(pomoTimer) return;
  pomoTimer = setInterval(async () => {
    pomoRemaining--;
    updatePomoUi();
    if(pomoRemaining <= 0){
      clearInterval(pomoTimer); pomoTimer = null;
      await sb.from("pomodoro_sessoes").insert({
        user_id: user.id,
        tarefa_id: $("#pomo-tarefa").value || null,
        tipo: pomoMode,
        duracao_min: pomoDuration
      });
      toast(`⏱️ Sessão de ${pomoDuration} min concluída!`);
      pomoRemaining = pomoDuration * 60;
      updatePomoUi();
      loadAll();
    }
  }, 1000);
};
$("#pomo-pause").onclick = () => { clearInterval(pomoTimer); pomoTimer = null; };
$("#pomo-reset").onclick = () => { clearInterval(pomoTimer); pomoTimer = null; pomoRemaining = pomoDuration * 60; updatePomoUi(); };

function renderPomodoroList(){
  const openTasks = tasks.filter(t => t.status !== "concluida");
  $("#pomo-tarefa").innerHTML = '<option value="">Foco livre</option>' + openTasks.map(t => `<option value="${t.id}">${esc(t.titulo)}</option>`).join("");
  $("#pomo-hist").innerHTML = pomos.length ? pomos.map(p => `
    <div class="rowi"><div class="grow"><b>${p.tipo === "foco" ? "🍅 Foco" : "☕ Pausa"} (${p.duracao_min} min)</b><br><small>${fdt(p.concluida_em)}</small></div></div>
  `).join("") : '<p class="vazio">Nenhuma sessão Pomodoro registrada ainda.</p>';
}

// 3. ANOTAÇÕES RÁPIDAS
$("#form-nota").onsubmit = async e => {
  e.preventDefault();
  await sb.from("notas_rapidas").insert({
    user_id: user.id,
    titulo: $("#n-tit").value.trim() || null,
    conteudo: $("#n-txt").value.trim(),
    cor: $("#n-cor").value,
    tags: $("#n-tags").value.split(",").map(s => s.trim()).filter(Boolean)
  });
  $("#form-nota").reset();
  toast("Anotação salva.");
  loadAll();
};

function renderNotas(){
  $("#grid-notas").innerHTML = notes.length ? notes.map(n => `
    <div class="pcard" style="border-left:4px solid ${col(n.cor)}">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <b>${esc(n.titulo || "Nota rápida")}</b>
        <div style="display:flex;gap:.3rem">
          <button class="btn sm" data-pin="${n.id}">${n.fixada ? "📌" : "Fixar"}</button>
          <button class="btn red sm" data-del-nota="${n.id}">×</button>
        </div>
      </div>
      <p style="white-space:pre-wrap;margin:.5rem 0">${esc(n.conteudo)}</p>
      <div>${(n.tags||[]).map(t => `<span class="tag-pill">#${esc(t)}</span>`).join("")}</div>
    </div>
  `).join("") : '<p class="vazio">Nenhuma anotação rápida salva.</p>';
}

$("#grid-notas").onclick = async e => {
  const pin = e.target.closest("[data-pin]");
  if(pin){
    const n = notes.find(x => x.id === pin.dataset.pin);
    await sb.from("notas_rapidas").update({fixada: !n.fixada}).eq("id", n.id);
    return loadAll();
  }
  const del = e.target.closest("[data-del-nota]");
  if(del){
    await sb.from("notas_rapidas").delete().eq("id", del.dataset.delNota);
    loadAll();
  }
};

// 4. CATEGORIAS & TAGS
$("#form-cat").onsubmit = async e => {
  e.preventDefault();
  await sb.from("categorias_item").insert({
    user_id: user.id,
    nome: $("#cat-nome").value.trim(),
    escopo: $("#cat-escopo").value,
    cor: $("#cat-cor").value
  });
  $("#cat-nome").value = "";
  toast("Categoria adicionada.");
  loadAll();
};
$("#form-tag").onsubmit = async e => {
  e.preventDefault();
  await sb.from("tags").upsert({
    user_id: user.id,
    nome: $("#tag-nome").value.trim().toLowerCase(),
    cor: $("#tag-cor").value
  }, {onConflict: "user_id,nome"});
  $("#tag-nome").value = "";
  toast("Tag adicionada.");
  loadAll();
};

function renderTaxonomia(){
  $("#list-cats").innerHTML = cats.map(c => `
    <div class="rowi"><i class="dot" style="background:${col(c.cor)}"></i><div class="grow"><b>${esc(c.nome)}</b> <small>(${esc(c.escopo)})</small></div><button class="btn red sm" data-del-c="${c.id}">Excluir</button></div>
  `).join("") || '<p class="vazio">Sem categorias.</p>';

  $("#list-tags").innerHTML = tags.map(t => `
    <span class="tag-pill" style="--tc:${col(t.cor)};font-size:.85rem;padding:.25rem .6rem">#${esc(t.nome)} <button style="border:0;background:none;cursor:pointer;margin-left:.3rem" data-del-tg="${t.id}">×</button></span>
  `).join("") || '<p class="vazio">Sem tags.</p>';
}

$("#list-cats").onclick = async e => {
  const b = e.target.closest("[data-del-c]");
  if(b){ await sb.from("categorias_item").delete().eq("id", b.dataset.delC); loadAll(); }
};
$("#list-tags").onclick = async e => {
  const b = e.target.closest("[data-del-tg]");
  if(b){ await sb.from("tags").delete().eq("id", b.dataset.delTg); loadAll(); }
};

// 5. ESTATÍSTICAS DE TAREFAS CONCLUÍDAS
function renderStats(){
  const total = tasks.length;
  const done = tasks.filter(t => t.status === "concluida");
  const taxa = total ? Math.round((done.length / total) * 100) : 0;
  const minFoco = pomos.filter(p => p.tipo === "foco").reduce((a, b) => a + Number(b.duracao_min), 0);

  $("#prod-kpis").innerHTML = `
    <div><b>${done.length}</b><span>Tarefas concluídas</span></div>
    <div><b>${taxa}%</b><span>Taxa de conclusão</span></div>
    <div><b>${minFoco} min</b><span>Tempo focado (Pomodoro)</span></div>`;

  const days = Array.from({length: 14}, (_, i) => tzDateKey(new Date(Date.now() - (13 - i) * 864e5)));
  const counts = days.map(dk => done.filter(t => t.concluida_em && tzDateKey(t.concluida_em) === dk).length);
  const maxC = Math.max(1, ...counts);

  $("#chart-tarefas-14d").innerHTML = `<div class="bar-chart-14">
    ${days.map((dk, i) => `
      <div class="bcol" title="${dk}: ${counts[i]} concluída(s)">
        <small>${counts[i]}</small>
        <div class="bfill" style="height:${Math.max(6, Math.round(counts[i]/maxC*120))}px"></div>
        <span>${dk.slice(8)}/${dk.slice(5,7)}</span>
      </div>
    `).join("")}
  </div>`;
}

await loadAll();
