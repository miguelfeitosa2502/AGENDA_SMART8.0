import {sb} from "./supabase.js";import {boot,$,esc,col,toast,log} from "./shell.js";
const user=await boot();if(!user)throw new Error("sem sessão");
const SL={ativo:"Ativo",pausado:"Pausado",concluido:"Concluído",arquivado:"Arquivado"};let items=[],edit=null;

async function load(){
  const [p, t, ev, mv] = await Promise.all([
    sb.from("projetos").select("*").order("created_at",{ascending:false}),
    sb.from("tarefas").select("projeto_id,status").not("projeto_id","is",null).neq("status","cancelada"),
    sb.from("compromissos").select("projeto_id,status").not("projeto_id","is",null).neq("status","cancelado"),
    sb.from("movimentacoes").select("projeto_id,status").not("projeto_id","is",null).neq("status","cancelado")
  ]);
  if(p.error)toast("Erro ao carregar projetos: "+p.error.message,1);

  const c={};
  const addCount = (pid, done) => {
    const o = c[pid] || (c[pid] = {a:0, t:0, tf:0, ev:0, mv:0});
    o.t++;
    if(done) o.a++;
    return o;
  };
  (t.data||[]).forEach(x => { const o = addCount(x.projeto_id, x.status==="concluida"); o.tf++; });
  (ev.data||[]).forEach(x => { const o = addCount(x.projeto_id, x.status==="concluido"); o.ev++; });
  (mv.data||[]).forEach(x => { const o = addCount(x.projeto_id, x.status==="pago"); o.mv++; });

  items=p.data||[];
  $("#grid").innerHTML=items.length?items.map(x=>{
    const o=c[x.id]||{a:0,t:0,tf:0,ev:0,mv:0}, pc=o.t?Math.round(o.a/o.t*100):0;
    const detalhes = [
      o.tf ? `${o.tf} tarefa(s)` : "",
      o.ev ? `${o.ev} compromisso(s)` : "",
      o.mv ? `${o.mv} lançamento(s)` : ""
    ].filter(Boolean).join(" · ");
    return`<div class="pcard" data-id="${x.id}" tabindex="0" role="button">
      <h3><i class="dot" style="background:${col(x.cor)}"></i>${esc(x.nome)}</h3>
      <small>${SL[x.status]}${x.data_fim?" · até "+new Date(x.data_fim+"T12:00:00").toLocaleDateString("pt-BR"):""}</small>
      <div class="prog" style="--c:${col(x.cor)}"><i style="width:${pc}%"></i></div>
      <small>${o.t?`${o.a} de ${o.t} itens concluídos (${pc}%)`:"Sem itens vinculados"}</small>
      ${detalhes ? `<br><small style="opacity:.8">${detalhes}</small>` : ""}
    </div>`;
  }).join(""):'<p class="vazio">Nenhum projeto ainda. Crie o primeiro para agrupar tarefas, compromissos e finanças.</p>';
}

const open=e=>{const c=e.target.closest(".pcard");if(c)abrir(items.find(x=>x.id===c.dataset.id))};
$("#grid").onclick=open;
$("#grid").onkeydown=e=>{if(e.key==="Enter")open(e)};

function abrir(p){
  edit=p||null;
  $("#dt").textContent=p?"Editar projeto":"Novo projeto";
  $("#n").value=p?.nome||"";
  $("#d").value=p?.descricao||"";
  $("#st").value=p?.status||"ativo";
  $("#cor").value=col(p?.cor);
  $("#di").value=p?.data_inicio||"";
  $("#df").value=p?.data_fim||"";
  $("#del").hidden=!p;
  $("#dlg").showModal();
}
$("#novo").onclick=()=>abrir();
$("#cancel").onclick=()=>$("#dlg").close();

$("#form").onsubmit=async x=>{
  x.preventDefault();
  const p={nome:$("#n").value.trim(),descricao:$("#d").value.trim()||null,status:$("#st").value,cor:$("#cor").value,data_inicio:$("#di").value||null,data_fim:$("#df").value||null};
  if(p.data_inicio&&p.data_fim&&p.data_fim<p.data_inicio)return toast("A data final deve ser depois da inicial.",1);
  const b=x.submitter;b.disabled=true;
  const r=edit?await sb.from("projetos").update(p).eq("id",edit.id).select("id").single():await sb.from("projetos").insert({...p,user_id:user.id}).select("id").single();
  b.disabled=false;
  if(r.error)return toast("Erro ao salvar: "+r.error.message,1);
  log(user,edit?"atualizar":"criar","projeto",r.data.id,`${edit?"Atualizou":"Criou"} o projeto "${p.nome}"`);
  toast("Projeto salvo.");
  $("#dlg").close();
  load();
};

$("#del").onclick=async()=>{
  const {error} = await sb.from("projetos").delete().eq("id",edit.id);
  if(!error){
    log(user,"excluir","projeto",edit.id,`Excluiu o projeto "${edit.nome}"`);
    toast("Projeto excluído.");
    $("#dlg").close();
    return load();
  }
  // Se houver itens vinculados, oferece arquivar automaticamente OU desvincular e excluir
  if(confirm(`"${edit.nome}" possui tarefas, compromissos ou lançamentos vinculados.

Clique em OK para ARQUIVAR o projeto preservando o histórico, ou Cancelar para desvincular os itens e excluir definitivamente.`)){
    await sb.from("projetos").update({status:"arquivado"}).eq("id",edit.id);
    log(user,"arquivar","projeto",edit.id,`Arquivou o projeto "${edit.nome}"`);
    toast("Projeto arquivado com sucesso.");
    $("#dlg").close();
    load();
  } else if(confirm(`Tem certeza que deseja DESVINCULAR todos os itens e EXCLUIR "${edit.nome}" permanentemente?`)){
    await Promise.all([
      sb.from("tarefas").update({projeto_id:null}).eq("projeto_id",edit.id),
      sb.from("compromissos").update({projeto_id:null}).eq("projeto_id",edit.id),
      sb.from("movimentacoes").update({projeto_id:null}).eq("projeto_id",edit.id)
    ]);
    const {error: delErr} = await sb.from("projetos").delete().eq("id",edit.id);
    if(delErr) return toast("Erro ao excluir: "+delErr.message,1);
    log(user,"excluir","projeto",edit.id,`Desvinculou itens e excluiu o projeto "${edit.nome}"`);
    toast("Projeto excluído e itens desvinculados.");
    $("#dlg").close();
    load();
  }
};
await load();
