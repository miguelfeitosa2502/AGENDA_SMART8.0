import {openMenu,askDate,askSel,askRem,showHist} from "./menu.js";
import {sb} from "./supabase.js";import {boot,$,esc,col,loc,fdt,toast,log,svg,fromTzInputToIso} from "./shell.js";
const user=await boot();if(!user)throw new Error("sem sessão");
const PL={baixa:"Baixa",media:"Média",alta:"Alta",urgente:"Urgente"};let items=[],proj=[],cats=[],edit=null;

async function load(){
  const[t,p,c]=await Promise.all([
    sb.from("tarefas").select("*").order("prazo",{ascending:true,nullsFirst:false}),
    sb.from("projetos").select("id,nome,cor").neq("status","arquivado").order("nome"),
    sb.from("categorias_item").select("id,nome,cor").in("escopo",["geral","tarefa"]).order("nome")
  ]);
  if(t.error)toast("Erro ao carregar tarefas: "+t.error.message,1);
  items=t.data||[];proj=p.data||[];cats=c.data||[];
  $("#pj").innerHTML='<option value="">Sem projeto</option>'+proj.map(x=>`<option value="${x.id}">${esc(x.nome)}</option>`).join("");
  const catOpts = cats.map(x=>`<option value="${x.id}">${esc(x.nome)}</option>`).join("");
  $("#cat").innerHTML='<option value="">Sem categoria</option>'+catOpts;
  $("#fc").innerHTML='<option value="">Todas as categorias</option>'+catOpts;
  render();
}

function render(){
  const s=$("#fs").value, pr=$("#fp").value, fc=$("#fc").value, ftag=$("#ftag").value.trim().toLowerCase();
  const l=items.filter(t=>(!s||t.status===s)&&(!pr||t.prioridade===pr)&&(!fc||t.categoria_id===fc)&&(!ftag||(t.tags||[]).some(tg=>tg.toLowerCase().includes(ftag))));
  $("#lista").innerHTML=l.length?l.map(t=>{
    const p=proj.find(x=>x.id===t.projeto_id), c=cats.find(x=>x.id===t.categoria_id), ok=t.status==="concluida", late=t.prazo&&!ok&&t.status!=="cancelada"&&new Date(t.prazo)<new Date();
    const tagsHtml = (t.tags||[]).map(tg=>`<span class="tag-pill">#${esc(tg)}</span>`).join("");
    return`<div class="rowi${ok?" done":""}">
      <button class="chkb" data-a="t" data-id="${t.id}" aria-label="${ok?"Reabrir":"Concluir"} tarefa">${ok?svg("ok"):""}</button>
      <div class="grow" data-a="e" data-id="${t.id}">
        <div>${esc(t.titulo)} ${c?`<span class="tag-pill" style="--tc:${col(c.cor)}">${esc(c.nome)}</span>`:""} ${tagsHtml}</div>
        <small>${p?`<i class="dot" style="background:${col(p.cor)}"></i>${esc(p.nome)} · `:""}<span class="${late?"late":""}">${t.prazo?fdt(t.prazo):"Sem prazo"}</span></small>
      </div>
      <span class="badge ${t.prioridade}">${PL[t.prioridade]}</span>
      <button class="kebab" data-a="m" data-id="${t.id}" aria-label="Mais ações">${svg("dots")}</button>
    </div>`;
  }).join(""):'<p class="vazio">Nenhuma tarefa encontrada. Use "Nova tarefa" para começar.</p>';
}
$("#fs").onchange=$("#fp").onchange=$("#fc").onchange=$("#ftag").oninput=render;

$("#lista").onclick=async e=>{
  const b=e.target.closest("[data-a]");if(!b)return;
  const t=items.find(x=>x.id===b.dataset.id);
  if(b.dataset.a==="e")return abrir(t);
  if(b.dataset.a==="m")return menuT(b,t);
  const ok=t.status==="concluida",{error}=await sb.from("tarefas").update({status:ok?"pendente":"concluida",concluida_em:ok?null:new Date().toISOString()}).eq("id",t.id);
  if(error)return toast("Erro: "+error.message,1);
  log(user,ok?"reabrir":"concluir","tarefa",t.id,`${ok?"Reabriu":"Concluiu"} a tarefa "${t.titulo}"`);
  load();
};

function abrir(t){
  edit=t||null;
  $("#dt").textContent=t?"Editar tarefa":"Nova tarefa";
  $("#t").value=t?.titulo||"";
  $("#d").value=t?.descricao||"";
  $("#pr").value=t?.prioridade||"media";
  $("#st").value=t?.status||"pendente";
  $("#pz").value=t?.prazo?loc(new Date(t.prazo)):"";
  $("#pj").value=t?.projeto_id||"";
  $("#cat").value=t?.categoria_id||"";
  $("#tags").value=(t?.tags||[]).join(", ");
  $("#del").hidden=!t;
  $("#dlg").showModal();
}
$("#novo").onclick=()=>abrir();
$("#cancel").onclick=()=>$("#dlg").close();

$("#form").onsubmit=async x=>{
  x.preventDefault();
  const st=$("#st").value;
  const tagsArr=$("#tags").value.split(",").map(s=>s.trim()).filter(Boolean);
  const p={
    titulo:$("#t").value.trim(),
    descricao:$("#d").value.trim()||null,
    prioridade:$("#pr").value,
    status:st,
    prazo:$("#pz").value?fromTzInputToIso($("#pz").value):null,
    projeto_id:$("#pj").value||null,
    categoria_id:$("#cat").value||null,
    tags:tagsArr,
    concluida_em:st==="concluida"?(edit?.concluida_em||new Date().toISOString()):null
  };
  if(!p.titulo)return toast("Informe o título.",1);
  const b=x.submitter;b.disabled=true;
  const r=edit?await sb.from("tarefas").update(p).eq("id",edit.id).select("id").single():await sb.from("tarefas").insert({...p,user_id:user.id,origem:"usuario"}).select("id").single();
  b.disabled=false;
  if(r.error)return toast("Erro ao salvar: "+r.error.message,1);
  log(user,edit?"atualizar":"criar","tarefa",r.data.id,`${edit?"Atualizou":"Criou"} a tarefa "${p.titulo}"`);
  toast("Tarefa salva.");
  $("#dlg").close();
  load();
};

$("#del").onclick=async()=>{
  if(!confirm(`Excluir "${edit.titulo}"?`))return;
  const{error}=await sb.from("tarefas").delete().eq("id",edit.id);
  if(error)return toast("Erro ao excluir: "+error.message,1);
  log(user,"excluir","tarefa",edit.id,`Excluiu a tarefa "${edit.titulo}"`);
  toast("Tarefa excluída.");
  $("#dlg").close();
  load();
};

await load();
if(location.search.includes("novo"))abrir();

function menuT(k,t){
  const it=(x,ic,fn,d)=>({t:x,ic,fn,danger:d}),ok=t.status==="concluida";
  const up=async(p,d)=>{const{error}=await sb.from("tarefas").update(p).eq("id",t.id);if(error)return toast("Erro: "+error.message,1);log(user,"atualizar","tarefa",t.id,d+' "'+t.titulo+'"');toast("Tarefa atualizada.");load()};
  openMenu(k,[
    it("Editar tarefa","edit",()=>abrir(t)),
    it("Duplicar tarefa","copy",async()=>{const{error}=await sb.from("tarefas").insert({user_id:user.id,titulo:t.titulo+" (cópia)",descricao:t.descricao,prioridade:t.prioridade,status:"pendente",prazo:t.prazo,projeto_id:t.projeto_id,categoria_id:t.categoria_id,tags:t.tags,origem:"usuario"});if(error)return toast("Erro: "+error.message,1);log(user,"criar","tarefa",t.id,'Duplicou a tarefa "'+t.titulo+'"');toast("Tarefa duplicada.");load()}),
    "-",
    it("Alterar prioridade","flag",async()=>{const v=await askSel("Alterar prioridade",Object.entries(PL),t.prioridade);if(v)up({prioridade:v},"Alterou a prioridade de")}),
    it("Definir prazo","clock",async()=>{const v=await askDate("Definir prazo",loc(t.prazo?new Date(t.prazo):new Date(Date.now()+36e5)));if(v)up({prazo:fromTzInputToIso(v)},"Definiu o prazo de")}),
    it("Configurar lembrete","bell",async()=>{if(!t.prazo)return toast("Defina um prazo antes de configurar o lembrete.",1);const m=await askRem();if(m===null)return;const d=new Date(new Date(t.prazo).getTime()-m*6e4);if(d<new Date())return toast("Esse horário de lembrete já passou.",1);
      await sb.from("lembretes").delete().eq("tarefa_id",t.id).eq("status","pendente").eq("canal","app");const{error}=await sb.from("lembretes").insert({user_id:user.id,tarefa_id:t.id,titulo:t.titulo,disparar_em:d.toISOString(),canal:"app"});if(error)return toast("Erro: "+error.message,1);log(user,"lembrete","tarefa",t.id,'Configurou lembrete para "'+t.titulo+'"');toast("Lembrete salvo.")}),
    it("Mover para projeto","proj",async()=>{const v=await askSel("Mover para projeto",[["","Sem projeto"],...proj.map(p=>[p.id,p.nome])],t.projeto_id||"");if(v!==null)up({projeto_id:v||null},"Moveu para projeto")}),
    "-",
    it(ok?"Reabrir tarefa":"Marcar como concluída","ok",()=>up({status:ok?"pendente":"concluida",concluida_em:ok?null:new Date().toISOString()},ok?"Reabriu":"Concluiu")),
    it("Ver histórico","hist",()=>showHist("tarefa",t.id,t.titulo)),
    "-",
    it("Excluir","trash",()=>{edit=t;$("#del").click()},1)
  ]);
}
