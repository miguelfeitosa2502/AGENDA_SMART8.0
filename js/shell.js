import {sb} from "./supabase.js";
import {runNotificacoes} from "./lembretes.js";

export const $=s=>document.querySelector(s);
export const $$=s=>[...document.querySelectorAll(s)];
export const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export const col=c=>/^#[0-9a-f]{6}$/i.test(c||"")?c:"#3D568F";
export const P=n=>String(n).padStart(2,"0");
export const brl=v=>Number(v||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});

// Estado global de sessão, perfil e preferências (incluindo fuso_horario e tema)
export const state = {
  user: null,
  perfil: null,
  prefs: {
    fuso_horario: Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo",
    tema: localStorage.getItem("as_tema") || "sistema",
    primeiro_dia_semana: 0,
    painel_widgets: ["stats","hoje","proximos","tarefas","financeiro_resumo","habitos_hoje"],
    notif_lembretes: true,
    notif_atrasadas: true,
    notif_resumo_diario: true,
    notif_resumo_hora: "08:00",
    notif_conflitos: true,
    notif_vencimentos: true
  }
};

// Aplica tema imediatamente antes mesmo do Supabase responder para evitar flash
export function applyTheme(tema){
  const t = tema || state.prefs.tema || "sistema";
  document.documentElement.dataset.theme = t;
  localStorage.setItem("as_tema", t);
}
applyTheme(localStorage.getItem("as_tema") || "sistema");

// Helpers de data/hora respeitando o fuso_horario do perfil/preferências
export function getTz(){
  return state.prefs?.fuso_horario || Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo";
}

export function tzParts(dateInput){
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: getTz(),
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hour12: false
  }).formatToParts(d);
  const m = {};
  parts.forEach(p => { if(p.type !== "literal") m[p.type] = p.value; });
  if(m.hour === "24") m.hour = "00";
  return m;
}

export function tzDateKey(dateInput){
  const p = tzParts(dateInput);
  return `${p.year}-${p.month}-${p.day}`;
}

export function tzLocalInput(dateInput){
  const p = tzParts(dateInput);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// Converte string YYYY-MM-DDTHH:mm interpretada no fuso_horario escolhido para ISO UTC
export function fromTzInputToIso(localStr){
  if(!localStr) return null;
  const [datePart, timePart = "00:00"] = localStr.split("T");
  const [y, m, d] = datePart.split("-").map(Number);
  const [hh, mm] = timePart.split(":").map(Number);
  const utcGuess = new Date(Date.UTC(y, m - 1, d, hh, mm, 0));
  const p = tzParts(utcGuess);
  const shownAsUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, 0);
  const offsetMs = shownAsUtc - utcGuess.getTime();
  return new Date(utcGuess.getTime() - offsetMs).toISOString();
}

export const loc = d => tzLocalInput(d);

export const fdt = s => {
  if(!s) return "";
  return new Date(s).toLocaleString("pt-BR", {
    timeZone: getTz(),
    day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit"
  });
};

export const fhm = s => {
  if(!s) return "";
  return new Date(s).toLocaleTimeString("pt-BR", {
    timeZone: getTz(),
    hour: "2-digit", minute: "2-digit"
  });
};

export const fdate = s => {
  if(!s) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + "T12:00:00Z") : new Date(s);
  return d.toLocaleDateString("pt-BR", { timeZone: getTz(), day: "2-digit", month: "short", year: "numeric" });
};

const IC = {
  painel:'<path d="M3 10.5 12 3l9 7.5V21H3z"/>',
  cal:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  tar:'<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12 3 3 5-6"/>',
  proj:'<path d="M3 7h7l2 2h9v11H3z"/>',
  fin:'<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>',
  hab:'<path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/>',
  prod:'<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>',
  ia:'<path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/>',
  rel:'<path d="M4 19h16M7 16V9M12 16V5M17 16v-4"/>',
  hist:'<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 8v4l3 2"/>',
  cfg:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  prof:'<circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-4 14.5-4 16 0"/>',
  out:'<path d="M9 21H4V3h5M16 17l5-5-5-5M21 12H9"/>',
  ok:'<path d="m5 12 5 5L20 7"/>',
  edit:'<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  copy:'<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>',
  flag:'<path d="M5 21V4h11l-2 4 2 4H5"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  bell:'<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/>',
  trash:'<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  dots:'<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  x:'<path d="M6 6l12 12M18 6 6 18"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon:'<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  tag:'<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1.5"/>',
  plus:'<path d="M12 5v14M5 12h14"/>'
};

export const svg = n => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n]||IC.tag}</svg>`;

export function toast(m, er){
  let box = $("#toasts");
  if(!box){ box = document.createElement("div"); box.id = "toasts"; document.body.append(box); }
  const t = document.createElement("div");
  t.className = "toast" + (er ? " er" : "");
  t.textContent = m;
  box.append(t);
  setTimeout(() => t.remove(), 4200);
}

export async function log(user, tipo, entidade, id, descricao, origem = "usuario"){
  try{
    await sb.from("historico_acoes").insert({
      user_id: user.id, tipo, entidade, entidade_id: id, descricao, origem
    });
  }catch(e){ console.warn(e); }
}

// Motor de Notificações In-App (lembretes vencidos, tarefas atrasadas, resumo diário, conflitos e vencimentos)
async function checkNotifications(user){
  const now = new Date();
  await runNotificacoes({
    sb, user, now, todayKey: tzDateKey(now), prefs: state.prefs,
    fdt, fdate, brl, tzParts, fromTzInputToIso, toast
  });
}

export async function renderNotifBell(){
  const btn = $("#btn-notif");
  if(!btn) return;
  const {count} = await sb.from("notificacoes").select("id", {count:"exact", head:true}).eq("lida", false);
  const badge = btn.querySelector(".nbadge");
  if(badge){
    badge.textContent = count > 9 ? "9+" : String(count || "");
    badge.hidden = !count;
  }
}

async function openNotifDrawer(){
  let pop = $("#notif-pop");
  if(pop){ pop.remove(); return; }
  const {data} = await sb.from("notificacoes").select("*").order("created_at", {ascending:false}).limit(25);
  pop = document.createElement("div");
  pop.id = "notif-pop";
  pop.className = "notif-pop";
  pop.innerHTML = `
    <div class="notif-hd">
      <b>Notificações</b>
      <button type="button" class="btn sm" id="notif-read-all">Marcar lidas</button>
    </div>
    <div class="notif-list">
      ${(data && data.length) ? data.map(n => `
        <a class="notif-item ${n.lida ? "" : "unread"}" href="${esc(n.link || "#")}" data-nid="${n.id}">
          <span class="ntag ${esc(n.tipo)}">${esc(n.tipo.replace("_"," "))}</span>
          <div><b>${esc(n.titulo)}</b><p>${esc(n.mensagem)}</p><small>${fdt(n.created_at)}</small></div>
        </a>
      `).join("") : '<p class="vazio" style="padding:1rem">Nenhuma notificação por enquanto.</p>'}
    </div>`;
  document.body.append(pop);
  $("#notif-read-all").onclick = async () => {
    await sb.from("notificacoes").update({lida: true}).eq("lida", false);
    pop.remove();
    renderNotifBell();
  };
  pop.querySelectorAll("[data-nid]").forEach(el => {
    el.onclick = async () => {
      await sb.from("notificacoes").update({lida: true}).eq("id", el.dataset.nid);
    };
  });
}

// As 10 seções completas do menu lateral
export const MENU_SECOES = [
  ["painel.html", "Início", "painel"],
  ["app.html", "Calendário", "cal"],
  ["tarefas.html", "Tarefas", "tar"],
  ["projetos.html", "Projetos", "proj"],
  ["financeiro.html", "Financeiro", "fin"],
  ["habitos.html", "Hábitos e Metas", "hab"],
  ["produtividade.html", "Produtividade", "prod"],
  ["assistente.html", "Assistente IA", "ia"],
  ["relatorios.html", "Relatórios", "rel"],
  ["historico.html", "Histórico", "hist"],
  ["configuracoes.html", "Configurações", "cfg"],
  ["perfil.html", "Perfil", "prof"]
];

export async function boot(){
  const {data} = await sb.auth.getSession();
  if(!data.session){
    location.replace("login.html");
    return null;
  }
  const user = data.session.user;
  state.user = user;

  const metaNome = user.user_metadata?.name || user.user_metadata?.full_name || user.email.split("@")[0];
  const metaAvatar = user.user_metadata?.avatar_url || user.user_metadata?.picture || null;

  await sb.from("perfis").upsert({id: user.id, nome: metaNome, foto_url: metaAvatar}, {onConflict: "id", ignoreDuplicates: true});
  await sb.from("preferencias").upsert({user_id: user.id}, {onConflict: "user_id", ignoreDuplicates: true});

  const [pfRes, prRes] = await Promise.all([
    sb.from("perfis").select("*").eq("id", user.id).maybeSingle(),
    sb.from("preferencias").select("*").eq("user_id", user.id).maybeSingle()
  ]);

  state.perfil = pfRes.data || {id: user.id, nome: metaNome, foto_url: metaAvatar};
  if(prRes.data){
    state.prefs = {...state.prefs, ...prRes.data};
  }
  applyTheme(state.prefs.tema);

  const nome = state.perfil.nome || metaNome;
  const av = state.perfil.foto_url || metaAvatar;
  const here = location.pathname.split("/").pop() || "painel.html";
  const side = $("#side");

  side.className = "drawer";
  side.setAttribute("aria-label", "Menu principal");
  side.innerHTML = `
    <div class="prof">
      ${/^(https:|data:image\/)/.test(av||"") ? `<img src="${esc(av)}" alt="">` : `<span class="av">${esc((nome[0]||"U").toUpperCase())}</span>`}
      <div><b>${esc(nome)}</b><small>${esc(user.email)}</small></div>
      <button class="x" id="fechar" aria-label="Fechar menu">${svg("x")}</button>
    </div>
    <nav>
      ${MENU_SECOES.map(([h, t, i]) => `<a href="${h}"${here === h ? ' class="on" aria-current="page"' : ""}>${svg(i)}<span>${t}</span></a>`).join("")}
    </nav>
    <div class="foot">
      <button id="sair">${svg("out")}<span>Sair</span></button>
    </div>`;

  const sc = document.createElement("div");
  const top = document.createElement("header");
  sc.className = "scrim";
  top.className = "top";
  top.innerHTML = `
    <button id="burger" aria-label="Abrir menu" aria-expanded="false">${svg("menu")}</button>
    <a href="painel.html" class="brand">Agenda Smart</a>
    <div style="margin-left:auto;display:flex;align-items:center;gap:.35rem">
      <a href="assistente.html" class="top-icon" title="Assistente IA" aria-label="Assistente IA">${svg("ia")}</a>
      <button id="btn-tema-rapido" class="top-icon" title="Alternar tema" aria-label="Alternar tema">${svg(state.prefs.tema === "escuro" ? "sun" : "moon")}</button>
      <button id="btn-notif" class="top-icon" title="Notificações" aria-label="Notificações">${svg("bell")}<span class="nbadge" hidden></span></button>
    </div>`;
  document.body.prepend(top);
  document.body.append(sc);

  const tog = o => {
    side.classList.toggle("open", o);
    sc.classList.toggle("open", o);
    $("#burger").setAttribute("aria-expanded", o);
  };
  $("#burger").onclick = () => tog(true);
  $("#fechar").onclick = sc.onclick = () => tog(false);
  addEventListener("keydown", e => { if(e.key === "Escape"){ tog(false); $("#notif-pop")?.remove(); } });
  $("#sair").onclick = async () => { await sb.auth.signOut(); location.href = "login.html"; };

  $("#btn-tema-rapido").onclick = async () => {
    const next = document.documentElement.dataset.theme === "escuro" ? "claro" : "escuro";
    applyTheme(next);
    state.prefs.tema = next;
    $("#btn-tema-rapido").innerHTML = svg(next === "escuro" ? "sun" : "moon");
    await sb.from("preferencias").update({tema: next}).eq("user_id", user.id);
  };

  $("#btn-notif").onclick = e => { e.stopPropagation(); openNotifDrawer(); };
  document.addEventListener("click", e => {
    const np = $("#notif-pop");
    if(np && !np.contains(e.target) && !e.target.closest("#btn-notif")) np.remove();
  });

  await checkNotifications(user);
  await renderNotifBell();
  return user;
}
