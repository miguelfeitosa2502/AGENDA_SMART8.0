import {boot,state,svg,esc,col,P,brl,toast,log,tzParts,tzDateKey,tzLocalInput,fromTzInputToIso,fhm,getTz} from "./shell.js";
import {openMenu,askDate,askSel,askRem,showHist} from "./menu.js";
import {sb} from "./supabase.js";

const $=s=>document.querySelector(s);
const D0=d=>new Date(d.getFullYear(),d.getMonth(),d.getDate());
const add=(d,n)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+n);
const K=d=>`${d.getFullYear()}-${P(d.getMonth()+1)}-${P(d.getDate())}`;
const fmt=(d,o)=>d.toLocaleDateString("pt-BR",o);
const ST={agendado:"",concluido:"Concluído",cancelado:"Cancelado"};

let user,view="semana",cur=D0(new Date()),ev=[],finEv=[],proj=[],cats=[],edit=null,fdw=0,showFin=true;

const ws=d=>add(d,-((d.getDay()-fdw+7)%7));
function range(){
  if(view==="dia")return[cur,add(cur,1)];
  if(view==="semana"){const s=ws(cur);return[s,add(s,7)]}
  if(view==="lista")return[cur,add(cur,60)];
  const s=ws(new Date(cur.getFullYear(),cur.getMonth(),1));
  return[s,add(s,42)];
}

async function load(){
  const[a,b]=range();
  const aIso=fromTzInputToIso(`${K(a)}T00:00`);
  const bIso=fromTzInputToIso(`${K(b)}T00:00`);

  const [evRes, finRes] = await Promise.all([
    sb.from("compromissos").select("*").lt("inicio",bIso).gt("fim",aIso).order("inicio"),
    showFin
      ? sb.from("movimentacoes").select("id,descricao,valor,tipo,status,data_vencimento").not("data_vencimento","is",null).gte("data_vencimento",K(a)).lt("data_vencimento",K(b)).neq("status","cancelado")
      : Promise.resolve({data:[]})
  ]);

  if(evRes.error) toast("Não foi possível carregar os compromissos: "+evRes.error.message,1);

  ev=(evRes.data||[]).map(e=>{
    const sp=tzParts(e.inicio), ep=tzParts(e.fim);
    return {
      ...e,
      s: new Date(e.inicio),
      e: new Date(e.fim),
      sKey: `${sp.year}-${sp.month}-${sp.day}`,
      eKey: `${ep.year}-${ep.month}-${ep.day}`,
      sHour: Number(sp.hour) + Number(sp.minute)/60,
      eHour: Number(ep.hour) + Number(ep.minute)/60,
      sHm: `${sp.hour}:${sp.minute}`,
      eHm: `${ep.hour}:${ep.minute}`
    };
  });

  finEv=(finRes.data||[]).map(f=>({
    ...f,
    isFin: true,
    sKey: f.data_vencimento
  }));

  render();
}

const dayEv=d=>{
  const dk=K(d);
  return ev.filter(e=>e.sKey<=dk && e.eKey>=dk);
};
const dayFin=d=>showFin ? finEv.filter(f=>f.sKey===K(d)) : [];

const catBadge=cid=>{
  const c=cats.find(x=>x.id===cid);
  return c ? `<span class="tag-pill" style="--tc:${col(c.cor)}">${esc(c.nome)}</span>` : "";
};
const tagsHtml=tags=>(tags||[]).map(t=>`<span class="tag-pill">#${esc(t)}</span>`).join("");

const finChip=f=>`<a href="financeiro.html" class="ev fin-ev ${f.tipo} ${f.status}" title="Vencimento financeiro: ${esc(f.descricao)} (${brl(f.valor)})">
  <b>${f.tipo==="despesa"?"💸 Pagar":"💰 Receber"}</b> ${esc(f.descricao)} · <b>${brl(f.valor)}</b> <small>(${f.status})</small>
</a>`;

const chip=e=>`<button class="ev ${e.status}" data-id="${e.id}" style="--c:${col(e.cor)}">${e.dia_inteiro?"":e.sHm+" "}${esc(e.titulo)}</button>`;

const row=e=>`<div class="evr">
  <button class="ev big ${e.status}" data-id="${e.id}" style="--c:${col(e.cor)}">
    <b>${e.dia_inteiro?"Dia inteiro":e.sHm+"–"+e.eHm}</b> ${esc(e.titulo)}
    ${catBadge(e.categoria_id)} ${tagsHtml(e.tags)}
    ${e.local?` <small>📍 ${esc(e.local)}</small>`:""}
    ${ST[e.status]?` <small>[${ST[e.status]}]</small>`:""}
  </button>
  <button class="kebab" data-m="${e.id}" aria-label="Mais ações">${svg("dots")}</button>
</div>`;

function renderTimeGrid(days){
  const hj = tzDateKey(new Date());
  const hours = Array.from({length: 24}, (_, i) => i);

  // Cabeçalho dos dias + faixa de dia inteiro e vencimentos financeiros
  let h = `<div class="tgrid-wrap">
    <div class="tgrid-head" style="grid-template-columns: 56px repeat(${days.length}, minmax(110px, 1fr))">
      <div class="tgrid-tz">${getTz().split("/").pop().replace("_"," ")}</div>
      ${days.map(d => {
        const dk = K(d);
        const allDay = dayEv(d).filter(e => e.dia_inteiro);
        const fins = dayFin(d);
        return `<div class="tgrid-day-hd ${dk===hj?"hj":""}" data-d="${dk}" data-h="9">
          <b>${fmt(d,{weekday:"short",day:"numeric"})}</b>
          <div class="allday-box">
            ${allDay.map(chip).join("")}
            ${fins.map(finChip).join("")}
          </div>
        </div>`;
      }).join("")}
    </div>
    <div class="tgrid-body" style="grid-template-columns: 56px repeat(${days.length}, minmax(110px, 1fr))">
      <div class="tgrid-hours">
        ${hours.map(hr => `<div class="tgrid-hr-lbl">${P(hr)}:00</div>`).join("")}
      </div>
      ${days.map(d => {
        const dk = K(d);
        const timed = dayEv(d).filter(e => !e.dia_inteiro);
        return `<div class="tgrid-col ${dk===hj?"hj":""}" data-col-d="${dk}">
          ${hours.map(hr => `<div class="tgrid-slot" data-d="${dk}" data-h="${hr}"></div>`).join("")}
          ${timed.map(e => {
            const topPx = Math.max(0, e.sHour * 48);
            const durHrs = Math.max(0.5, (e.eHour > e.sHour ? e.eHour - e.sHour : 1));
            const heightPx = Math.max(24, durHrs * 48 - 2);
            return `<div class="ev-timed ${e.status}" draggable="true" data-id="${e.id}" style="top:${topPx}px;height:${heightPx}px;--c:${col(e.cor)}">
              <div class="ev-timed-head"><b>${e.sHm}–${e.eHm}</b><span>${esc(e.titulo)}</span></div>
              <div class="ev-timed-meta">${catBadge(e.categoria_id)} ${tagsHtml(e.tags)}</div>
              <button type="button" class="kebab mini" data-m="${e.id}" aria-label="Ações">${svg("dots")}</button>
            </div>`;
          }).join("")}
        </div>`;
      }).join("")}
    </div>
  </div>`;
  return h;
}

function render(){
  document.querySelectorAll(".tabs button").forEach(b=>b.classList.toggle("on",b.dataset.v===view));
  const hj=tzDateKey(new Date()),c=$("#cal");let h="";
  if(view==="mes"){
    $("#titulo").textContent=fmt(cur,{month:"long",year:"numeric"});
    const s=range()[0];
    h='<div class="g7 head">'+Array.from({length:7},(_,i)=>`<span>${fmt(add(s,i),{weekday:"short"})}</span>`).join("")+'</div><div class="g7 mes">';
    for(let i=0;i<42;i++){
      const d=add(s,i), l=dayEv(d), f=dayFin(d);
      const total = l.length + f.length;
      const items = [...l.map(chip), ...f.map(finChip)];
      h+=`<div class="cell${d.getMonth()!==cur.getMonth()?" out":""}${K(d)===hj?" hj":""}" data-d="${K(d)}">
        <span class="n">${d.getDate()}</span>
        ${items.slice(0,3).join("")}
        ${total>3?`<small>+${total-3} mais</small>`:""}
      </div>`;
    }
    h+="</div>";
  } else if(view==="semana"){
    const s=ws(cur);
    $("#titulo").textContent=fmt(s,{day:"numeric",month:"short"})+" – "+fmt(add(s,6),{day:"numeric",month:"short",year:"numeric"});
    const days=Array.from({length:7},(_,i)=>add(s,i));
    h=renderTimeGrid(days);
  } else if(view==="dia"){
    $("#titulo").textContent=fmt(cur,{weekday:"long",day:"numeric",month:"long",year:"numeric"});
    h=renderTimeGrid([cur]);
  } else {
    $("#titulo").textContent="Próximos 60 dias";
    const m=new Map();
    ev.forEach(e=>{const k=e.sKey<K(cur)?K(cur):e.sKey;(m.get(k)||m.set(k,[]).get(k)).push({type:"ev",data:e})});
    if(showFin) finEv.forEach(f=>{const k=f.sKey;(m.get(k)||m.set(k,[]).get(k)).push({type:"fin",data:f})});
    h='<div class="lista">'+(m.size?[...m].sort().map(([k,l])=>`<h3>${fmt(new Date(k+"T12:00:00"),{weekday:"long",day:"numeric",month:"long"})}</h3>${l.map(x=>x.type==="fin"?finChip(x.data):row(x.data)).join("")}`).join(""):'<p class="vazio">Nenhum compromisso ou vencimento neste período.</p>')+"</div>";
  }
  c.innerHTML=h;
  c.querySelectorAll(".ev:not(.fin-ev)").forEach(b=>b.draggable=true);
}

$("#cal").onclick=e=>{
  if(e.target.closest(".fin-ev")) return;
  const k=e.target.closest(".kebab");
  if(k){e.stopPropagation();return menuE(k,ev.find(x=>x.id===k.dataset.m))}
  const b=e.target.closest(".ev, .ev-timed");
  if(b)return abrir(ev.find(x=>x.id===b.dataset.id));
  const slot=e.target.closest("[data-d]");
  if(slot){
    const hr = slot.dataset.h !== undefined ? Number(slot.dataset.h) : 9;
    abrir(null, slot.dataset.d, hr);
  }
};

const step=n=>{cur=view==="mes"?new Date(cur.getFullYear(),cur.getMonth()+n,1):add(cur,n*(view==="semana"?7:view==="lista"?60:1));load()};
$("#prev").onclick=()=>step(-1);$("#next").onclick=()=>step(1);$("#hoje").onclick=()=>{cur=D0(new Date());load()};
document.querySelectorAll(".tabs button").forEach(b=>b.onclick=()=>{view=b.dataset.v;load()});
$("#toggle-fin").onchange=e=>{showFin=e.target.checked;load()};

function tipos(ad){$("#i").type=$("#f").type=ad?"date":"datetime-local"}
$("#dia").onchange=e=>{const ad=e.target.checked,i=$("#i").value.slice(0,10),f=$("#f").value.slice(0,10);tipos(ad);$("#i").value=ad?i:i+"T09:00";$("#f").value=ad?f:f+"T10:00"};
$("#p").onchange=e=>{const p=proj.find(x=>x.id===e.target.value);if(p)$("#cor").value=col(p.cor)};
$("#cat").onchange=e=>{const c=cats.find(x=>x.id===e.target.value);if(c && !$("#p").value)$("#cor").value=col(c.cor)};

function abrir(e, diaStr, horaInicio = 9){
  edit=e||null;
  $("#dt").textContent=e?"Editar compromisso":"Novo compromisso";
  $("#p").innerHTML='<option value="">Sem projeto</option>'+proj.map(p=>`<option value="${p.id}">${esc(p.nome)}</option>`).join("");
  $("#cat").innerHTML='<option value="">Sem categoria</option>'+cats.map(c=>`<option value="${c.id}">${esc(c.nome)}</option>`).join("");

  let iVal, fVal;
  if(e){
    iVal = e.dia_inteiro ? e.sKey : tzLocalInput(e.s);
    fVal = e.dia_inteiro ? e.eKey : tzLocalInput(e.e);
  } else {
    const baseDia = diaStr || K(cur);
    const hIni = P(Math.min(22, Math.max(0, horaInicio)));
    const hFim = P(Math.min(23, Math.max(1, horaInicio + 1)));
    iVal = `${baseDia}T${hIni}:00`;
    fVal = `${baseDia}T${hFim}:00`;
  }

  $("#t").value=e?.titulo||"";
  $("#d").value=e?.descricao||"";
  $("#l").value=e?.local||"";
  $("#dia").checked=!!e?.dia_inteiro;
  tipos(!!e?.dia_inteiro);
  $("#i").value=iVal;
  $("#f").value=fVal;
  $("#p").value=e?.projeto_id||"";
  $("#cat").value=e?.categoria_id||"";
  $("#tags").value=(e?.tags||[]).join(", ");
  $("#st").value=e?.status||"agendado";
  $("#cor").value=col(e?.cor);
  $("#del").hidden=!e;
  $("#dlg").showModal();
}

$("#novo").onclick=()=>abrir();
$("#cancel").onclick=()=>$("#dlg").close();

$("#form").onsubmit=async x=>{
  x.preventDefault();
  const ad=$("#dia").checked;
  const sIso = ad ? fromTzInputToIso($("#i").value+"T00:00") : fromTzInputToIso($("#i").value);
  const fIso = ad ? fromTzInputToIso(($("#f").value||$("#i").value)+"T23:59") : fromTzInputToIso($("#f").value);
  if(!(new Date(fIso) > new Date(sIso))) return toast("O término deve ser depois do início.",1);

  const tagsArr = $("#tags").value.split(",").map(s=>s.trim()).filter(Boolean);
  const p={
    titulo:$("#t").value.trim(),
    descricao:$("#d").value.trim()||null,
    local:$("#l").value.trim()||null,
    inicio:sIso,
    fim:fIso,
    dia_inteiro:ad,
    projeto_id:$("#p").value||null,
    categoria_id:$("#cat").value||null,
    tags:tagsArr,
    status:$("#st").value,
    cor:$("#cor").value
  };
  if(!p.titulo)return toast("Informe o título.",1);

  const cf=await conflitos(sIso,fIso,edit?.id);
  if(cf.length&&!confirm("Conflita com: "+cf.map(c=>c.titulo).join(", ")+". Salvar mesmo assim?"))return;

  const b=x.submitter;b.disabled=true;
  const r=edit
    ? await sb.from("compromissos").update(p).eq("id",edit.id).select("id").single()
    : await sb.from("compromissos").insert({...p,user_id:user.id,origem:"usuario"}).select("id").single();
  b.disabled=false;
  if(r.error)return toast("Erro ao salvar: "+r.error.message,1);

  log(user,edit?"atualizar":"criar","compromisso",r.data.id,`${edit?"Atualizou":"Criou"} o compromisso "${p.titulo}"`);
  toast(edit?"Compromisso atualizado.":"Compromisso criado.");
  $("#dlg").close();
  load();
};

$("#del").onclick=async()=>{
  if(!confirm(`Excluir "${edit.titulo}"?`))return;
  const{error}=await sb.from("compromissos").delete().eq("id",edit.id);
  if(error)return toast("Erro ao excluir: "+error.message,1);
  log(user,"excluir","compromisso",edit.id,`Excluiu o compromisso "${edit.titulo}"`);
  toast("Compromisso excluído.");
  $("#dlg").close();
  load();
};

async function conflitos(sIso,fIso,id){
  let q=sb.from("compromissos").select("id,titulo").lt("inicio",fIso).gt("fim",sIso).neq("status","cancelado");
  if(id)q=q.neq("id",id);
  const{data}=await q;
  return data||[];
}

// Drag & Drop completo: entre dias (Mês, Semana, Dia) E mudança de horário na grade (Semana, Dia)
const cal=$("#cal");
let arr=null;

cal.addEventListener("dragstart",e=>{
  const b=e.target.closest("[data-id]");
  if(b && !b.classList.contains("fin-ev")){
    arr=b.dataset.id;
    e.dataTransfer.effectAllowed="move";
    e.dataTransfer.setData("text/plain",arr);
  }
});

cal.addEventListener("dragover",e=>{
  const target = e.target.closest(".tgrid-slot, .cell, .tgrid-day-hd");
  if(target && arr){
    e.preventDefault();
    document.querySelectorAll(".over").forEach(x=>x.classList.remove("over"));
    target.classList.add("over");
  }
});

cal.addEventListener("drop",async e=>{
  const target = e.target.closest(".tgrid-slot, .cell, .tgrid-day-hd");
  if(!target || !arr) return;
  e.preventDefault();
  const x = ev.find(v => v.id === arr);
  arr = null;
  document.querySelectorAll(".over").forEach(el=>el.classList.remove("over"));
  if(!x) return;

  const alvoDia = target.dataset.d;
  const temHora = target.dataset.h !== undefined && !x.dia_inteiro;
  const novaHora = temHora ? Number(target.dataset.h) : Number(x.sHm.split(":")[0]);
  const novoMin = temHora ? 0 : Number(x.sHm.split(":")[1]);

  const nsIso = fromTzInputToIso(`${alvoDia}T${P(novaHora)}:${P(novoMin)}`);
  const durMs = x.e.getTime() - x.s.getTime();
  const nfIso = new Date(new Date(nsIso).getTime() + durMs).toISOString();

  if(nsIso === x.inicio) return;

  const cf = await conflitos(nsIso, nfIso, x.id);
  if(cf.length && !confirm("Conflita com: "+cf.map(c=>c.titulo).join(", ")+". Mover mesmo assim?")) return load();

  const {error} = await sb.from("compromissos").update({inicio: nsIso, fim: nfIso}).eq("id", x.id);
  if(error) toast("Erro ao mover: "+error.message,1);
  else {
    log(user,"mover","compromisso",x.id,`Moveu "${x.titulo}" para ${alvoDia} ${P(novaHora)}:${P(novoMin)}`);
    toast(`Compromisso movido para ${alvoDia.split("-").reverse().join("/")} às ${P(novaHora)}:${P(novoMin)}.`);
  }
  load();
});

cal.addEventListener("dragend",()=>{
  arr=null;
  document.querySelectorAll(".over").forEach(x=>x.classList.remove("over"));
});

$("#cal").addEventListener("contextmenu",e=>{
  const b=e.target.closest("[data-id]");
  if(b && !b.classList.contains("fin-ev")){
    e.preventDefault();
    menuE(b,ev.find(x=>x.id===b.dataset.id),{right:e.clientX,top:e.clientY,bottom:e.clientY});
  }
});

function menuE(k,x,at){
  if(!x)return;
  const it=(t,ic,fn,d)=>({t,ic,fn,danger:d});
  const up=async(p,v)=>{
    const{error}=await sb.from("compromissos").update(p).eq("id",x.id);
    if(error)return toast("Erro: "+error.message,1);
    log(user,"atualizar","compromisso",x.id,`${v} "${x.titulo}"`);
    toast("Compromisso atualizado.");
    load();
  };
  openMenu(k,[
    it("Editar compromisso","edit",()=>abrir(x)),
    it("Duplicar compromisso","copy",async()=>{
      const{error}=await sb.from("compromissos").insert({user_id:user.id,titulo:x.titulo+" (cópia)",descricao:x.descricao,local:x.local,inicio:x.inicio,fim:x.fim,dia_inteiro:x.dia_inteiro,projeto_id:x.projeto_id,categoria_id:x.categoria_id,tags:x.tags,status:"agendado",cor:x.cor,origem:"usuario"});
      if(error)return toast("Erro: "+error.message,1);
      log(user,"criar","compromisso",x.id,`Duplicou "${x.titulo}"`);
      toast("Compromisso duplicado.");
      load();
    }),
    "-",
    it("Reagendar","clock",async()=>{
      const v=await askDate("Reagendar",tzLocalInput(x.s));
      if(!v)return;
      const nsIso=fromTzInputToIso(v), nfIso=new Date(new Date(nsIso).getTime()+(x.e-x.s)).toISOString();
      const cf=await conflitos(nsIso,nfIso,x.id);
      if(cf.length&&!confirm("Conflita com: "+cf.map(c=>c.titulo).join(", ")+". Reagendar mesmo assim?"))return;
      up({inicio:nsIso,fim:nfIso},"Reagendou");
    }),
    it("Configurar lembrete","bell",async()=>{
      const m=await askRem();
      if(m===null)return;
      const d=new Date(x.s.getTime()-m*6e4);
      if(d<new Date())return toast("Esse horário de lembrete já passou.",1);
      await sb.from("lembretes").delete().eq("compromisso_id",x.id).eq("status","pendente").eq("canal","app");
      const{error}=await sb.from("lembretes").insert({user_id:user.id,compromisso_id:x.id,titulo:x.titulo,disparar_em:d.toISOString(),canal:"app"});
      if(error)return toast("Erro: "+error.message,1);
      log(user,"lembrete","compromisso",x.id,`Configurou lembrete para "${x.titulo}"`);
      toast("Lembrete salvo.");
    }),
    it("Mover para projeto","proj",async()=>{
      const v=await askSel("Mover para projeto",[["","Sem projeto"],...proj.map(p=>[p.id,p.nome])],x.projeto_id||"");
      if(v!==null)up({projeto_id:v||null},"Moveu para projeto");
    }),
    "-",
    it("Marcar como concluído","ok",()=>up({status:"concluido"},"Concluiu")),
    it("Ver histórico","hist",()=>showHist("compromisso",x.id,x.titulo)),
    "-",
    it("Excluir","trash",()=>{edit=x;$("#del").click()},1)
  ],at);
}

user = await boot();
if(user){
  fdw = state.prefs.primeiro_dia_semana ?? 0;
  const [pj, ct] = await Promise.all([
    sb.from("projetos").select("id,nome,cor").eq("status","ativo").order("nome"),
    sb.from("categorias_item").select("id,nome,cor").in("escopo",["geral","compromisso"]).order("nome")
  ]);
  proj = pj.data || [];
  cats = ct.data || [];
  await load();
  if(location.search.includes("novo")) setTimeout(()=>abrir(), 300);
}
