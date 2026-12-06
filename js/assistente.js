import {sb} from "./supabase.js";
import {boot,$,esc,toast,log,getTz,fdt} from "./shell.js";
const user = await boot();
if(!user) throw new Error("sem sessão");

// A tabela ia_conversas guarda UMA conversa por linha, com as mensagens no campo jsonb "mensagens".
let conv = null, msgs = [], busy = false;
const hoje = () => new Date().toISOString().slice(0, 10);
const add = (papel, conteudo, extra = {}) => msgs.push({id: crypto.randomUUID(), papel, conteudo, created_at: new Date().toISOString(), ...extra});
const fmtTxt = t => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");

async function loadChat(){
  if(!conv){
    const {data} = await sb.from("ia_conversas").select("*").eq("arquivada", false).order("updated_at", {ascending: false}).limit(1);
    conv = data?.[0] || null;
    if(!conv){
      const r = await sb.from("ia_conversas").insert({user_id: user.id, titulo: "Assistente", mensagens: []}).select("*").single();
      if(r.error) toast("Não foi possível iniciar a conversa: " + r.error.message, 1);
      conv = r.data;
    }
  }
  msgs = Array.isArray(conv?.mensagens) ? conv.mensagens : [];
  renderChat();
}
async function save(){
  if(!conv) return;
  const {error} = await sb.from("ia_conversas").update({mensagens: msgs.slice(-200), updated_at: new Date().toISOString()}).eq("id", conv.id);
  if(error) toast("Erro ao salvar a conversa: " + error.message, 1);
}

function renderChat(){
  const box = $("#chat-box");
  if(!msgs.length && !busy){
    box.innerHTML = `<div class="chat-msg assistant"><b>Assistente Agenda Smart</b><p>Olá! Posso consultar seus compromissos, tarefas e finanças, ou preparar alterações. Nada é gravado sem a sua confirmação.</p></div>`;
    return;
  }
  box.innerHTML = msgs.map(m => {
    const p = m.acao_pendente;
    return `<div class="chat-msg ${esc(m.papel)}"><div>${fmtTxt(m.conteudo || "")}</div>${p ? `
      <div class="confirm-card"><b>⚠️ Confirmação necessária (${esc(p.operacao)} ${esc(p.entidade)})</b><p>${esc(p.resumo)}</p>
      <div style="display:flex;gap:.5rem"><button class="btn pri sm" data-confirm-id="${m.id}">Confirmar e executar</button><button class="btn sm" data-reject-id="${m.id}">Cancelar</button></div></div>` : ""}
      <small>${fdt(m.created_at)}</small></div>`;
  }).join("") + (busy ? '<div class="chat-msg assistant thinking">Pensando…</div>' : "");
  box.scrollTop = box.scrollHeight;
}

const CAMPOS = {
  compromisso: ["titulo","descricao","local","inicio","fim","dia_inteiro","status","cor","projeto_id"],
  tarefa: ["titulo","descricao","prioridade","status","prazo","projeto_id"],
  movimentacao: ["tipo","descricao","valor","data_competencia","data_vencimento","status","carteira_id","categoria_id","projeto_id"]
};
async function executeMutation(a){
  const tbl = {compromisso: "compromissos", tarefa: "tarefas", movimentacao: "movimentacoes"}[a.entidade];
  if(!tbl) throw new Error("Entidade inválida: " + a.entidade);
  const dados = {};
  for(const k of CAMPOS[a.entidade]) if(a.dados && a.dados[k] !== undefined && a.dados[k] !== "") dados[k] = a.dados[k];
  if(a.operacao === "criar"){
    if(a.entidade === "compromisso" && dados.inicio && !dados.fim) dados.fim = new Date(new Date(dados.inicio).getTime() + 36e5).toISOString();
    if(a.entidade === "movimentacao"){ dados.data_competencia ||= hoje(); dados.status ||= "pago"; }
    const payload = {...dados, user_id: user.id};
    if(a.entidade !== "movimentacao") payload.origem = "ia";
    const {data, error} = await sb.from(tbl).insert(payload).select("id").single();
    if(error) throw error;
    await log(user, "criar", a.entidade, data.id, `[IA] ${a.resumo}`);
  } else {
    if(!a.id) throw new Error("A proposta não trouxe o ID do registro.");
    const q = a.operacao === "excluir" ? sb.from(tbl).delete().eq("id", a.id) : sb.from(tbl).update(dados).eq("id", a.id);
    const {error} = await q;
    if(error) throw error;
    await log(user, a.operacao === "excluir" ? "excluir" : "atualizar", a.entidade, a.id, `[IA] ${a.resumo}`);
  }
}

$("#chat-box").onclick = async e => {
  const conf = e.target.closest("[data-confirm-id]"), rej = e.target.closest("[data-reject-id]");
  const id = (conf || rej)?.dataset.confirmId || rej?.dataset.rejectId;
  const m = msgs.find(x => x.id === id);
  if(!m?.acao_pendente) return;
  if(conf){
    conf.disabled = true;
    try{
      await executeMutation(m.acao_pendente);
      const r = m.acao_pendente.resumo; delete m.acao_pendente;
      add("assistant", `✅ Feito: ${r}`); await save(); toast("Alteração aplicada."); renderChat();
    }catch(err){ toast("Erro ao executar: " + (err.message || err), 1); conf.disabled = false; }
  } else {
    delete m.acao_pendente; add("assistant", "❌ Cancelado. Nenhuma alteração foi feita."); await save(); renderChat();
  }
};

async function sendMessage(text){
  text = (text || "").trim();
  if(!text || busy) return;
  const historico = msgs.filter(m => m.conteudo).slice(-10).map(m => ({papel: m.papel, conteudo: m.conteudo}));
  add("user", text); busy = true; $("#chat-send").disabled = true; renderChat(); await save();
  const {data, error} = await sb.functions.invoke("assistente-ia", {body: {mensagem: text, historico, fuso_horario: getTz()}});
  let erro = data?.error || null;
  if(error && !erro){
    try{ erro = (await error.context.json()).error; }catch{ erro = null; }
    erro ||= /not found|404/i.test(error.message || "") ? "A função assistente-ia não está publicada neste projeto." : (error.message || "Falha ao falar com o assistente.");
  }
  if(erro) add("assistant", "⚠️ " + erro);
  else add("assistant", data.resposta, data.acao_pendente ? {acao_pendente: data.acao_pendente} : {});
  busy = false; $("#chat-send").disabled = false; await save(); renderChat();
}

$("#chat-form").onsubmit = async e => { e.preventDefault(); const i = $("#chat-input"), t = i.value; i.value = ""; await sendMessage(t); };
document.querySelectorAll("[data-prompt]").forEach(b => b.onclick = () => sendMessage(b.dataset.prompt));
$("#btn-limpar-chat").onclick = async () => {
  if(!confirm("Limpar toda a conversa com o Assistente IA?")) return;
  msgs = []; await save(); renderChat();
};
await loadChat();
