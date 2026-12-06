// Lógica de gravação de notificações e disparo de lembretes (sem DOM, com o cliente Supabase injetado → testável em Node).

// Grava a notificação de forma idempotente (unique user_id + chave_unica ⇒ sem duplicatas).
// Retorna true somente se o Supabase confirmou a operação; erros são registrados, nunca ignorados.
export async function saveNotif(sb, row){
  try{
    const {error} = await sb.from("notificacoes").upsert(row, {onConflict: "user_id,chave_unica", ignoreDuplicates: true});
    if(error){ console.warn("Notificação não gravada:", error.message); return false; }
    return true;
  }catch(e){ console.warn("Notificação não gravada:", e?.message || e); return false; }
}

// Status reais de public.lembretes (CHECK lembretes_status_check). O valor antigo usado pelo código (disparado) não existe no banco.
// pendente = aguardando disparo (é o único status lido/escrito pelo restante do app: criar, reconfigurar e consultar);
// enviado = já entregue ao usuário (aqui: notificação in-app gravada); cancelado / falhou = não usados por este fluxo.
// Canais de lembrete: o navegador só processa "app". Lembretes "email" pertencem à Edge Function enviar-lembretes.
export const CANAL_APP = "app";
export const LEMBRETE_STATUS = Object.freeze({PENDENTE: "pendente", ENVIADO: "enviado", CANCELADO: "cancelado", FALHOU: "falhou"});

// Ordem obrigatória por lembrete: 1) salvar notificação → 2) verificar → 3) marcar "enviado" → 4) avisar na tela.
// Se qualquer passo falhar, o lembrete continua "pendente" e é tentado de novo na próxima abertura
// (a chave_unica impede notificação duplicada; o toast só aparece quando ESTE cliente conseguiu marcar o lembrete).
export async function dispararLembretes({sb, user, now, fdt, toast}){
  const {data: rems, error: qe} = await sb.from("lembretes").select("*").eq("status", LEMBRETE_STATUS.PENDENTE).eq("canal", CANAL_APP).lte("disparar_em", now.toISOString());
  if(qe){ console.warn("Não foi possível ler lembretes:", qe.message); return {disparados: 0, falhas: 1}; }
  let disparados = 0, falhas = 0;
  for(const r of (rems || [])){
    const ok = await saveNotif(sb, {
      user_id: user.id,
      tipo: "lembrete",
      titulo: "Lembrete: " + r.titulo,
      mensagem: `Agendado para ${fdt(r.disparar_em)}`,
      link: r.compromisso_id ? "app.html" : "tarefas.html",
      chave_unica: `lembrete_${r.id}`
    });
    if(!ok){ falhas++; continue; }               // notificação não salva ⇒ continua "pendente" (nada é marcado como enviado)
    const {data: upd, error: ue} = await sb.from("lembretes").update({status: LEMBRETE_STATUS.ENVIADO}).eq("id", r.id).eq("status", LEMBRETE_STATUS.PENDENTE).eq("canal", CANAL_APP).select("id");
    if(ue){ console.warn("Lembrete não pôde ser marcado como enviado:", ue.message); falhas++; continue; }
    if(!upd || !upd.length) continue;            // outra aba já processou: sem toast duplicado
    disparados++;
    toast("🔔 Lembrete: " + r.titulo);
  }
  return {disparados, falhas};
}

// ---------------------------------------------------------------------------
// Demais notificações (atrasadas, vencimentos, resumo diário, conflitos).
// Regras: toda consulta tem o erro verificado; consulta com erro NUNCA vira "lista vazia"
// (nenhuma notificação é criada a partir dela); cada bloco é isolado, então uma falha não
// impede os demais. O log traz só o nome do bloco e a mensagem/código do erro (sem dados do usuário).
const logErr = (bloco, e) => console.warn(`Notificações [${bloco}]:`, (e && (e.message || e.code)) || "erro desconhecido");

async function guard(bloco, fn){
  try{ return await fn(); }
  catch(e){ logErr(bloco, e); return {falhas: 1}; }     // erro de rede/exceção: isolado
}

export async function notifTarefasAtrasadas(c){
  const {data, error} = await c.sb.from("tarefas").select("id,titulo,prazo")
    .in("status", ["pendente", "em_andamento"]).lt("prazo", c.now.toISOString()).limit(10);
  if(error){ logErr("tarefas atrasadas", error); return {falhas: 1}; }
  let falhas = 0;
  for(const t of (data || [])){
    const ok = await saveNotif(c.sb, {
      user_id: c.user.id, tipo: "atrasada", titulo: "Tarefa atrasada",
      mensagem: `"${t.titulo}" venceu em ${c.fdt(t.prazo)}`, link: "tarefas.html",
      chave_unica: `atrasada_${t.id}_${c.todayKey}`
    });
    if(!ok) falhas++;
  }
  return {falhas};
}

export async function notifVencimentos(c){
  const {data, error} = await c.sb.from("movimentacoes").select("id,descricao,valor,tipo,data_vencimento")
    .eq("status", "pendente").lte("data_vencimento", c.todayKey).limit(10);
  if(error){ logErr("contas a vencer", error); return {falhas: 1}; }
  let falhas = 0;
  for(const m of (data || [])){
    const ok = await saveNotif(c.sb, {
      user_id: c.user.id, tipo: "vencimento",
      titulo: m.tipo === "despesa" ? "Conta a pagar vencendo" : "Conta a receber prevista",
      mensagem: `${m.descricao} (${c.brl(m.valor)}) — vencimento ${c.fdate(m.data_vencimento)}`, link: "financeiro.html",
      chave_unica: `venc_${m.id}_${c.todayKey}`
    });
    if(!ok) falhas++;
  }
  return {falhas};
}

export async function notifResumoDiario(c){
  const parts = c.tzParts(c.now);
  if(`${parts.hour}:${parts.minute}` < (c.prefs.notif_resumo_hora || "08:00")) return {falhas: 0};
  const startDay = c.fromTzInputToIso(`${c.todayKey}T00:00`), endDay = c.fromTzInputToIso(`${c.todayKey}T23:59`);
  const [ev, tf] = await Promise.all([
    c.sb.from("compromissos").select("id", {count: "exact", head: true}).lt("inicio", endDay).gt("fim", startDay).neq("status", "cancelado"),
    c.sb.from("tarefas").select("id", {count: "exact", head: true}).in("status", ["pendente", "em_andamento"])
  ]);
  // Sem checar o erro, count=null viraria "0 compromissos" (resumo falso). Qualquer falha ⇒ não cria resumo.
  if(ev.error || tf.error){ logErr("resumo diário", ev.error || tf.error); return {falhas: 1}; }
  if(typeof ev.count !== "number" || typeof tf.count !== "number"){ logErr("resumo diário", {message: "contagem indisponível"}); return {falhas: 1}; }
  const ok = await saveNotif(c.sb, {
    user_id: c.user.id, tipo: "resumo_diario", titulo: "Resumo do seu dia",
    mensagem: `Você tem ${ev.count} compromisso(s) hoje e ${tf.count} tarefa(s) em aberto.`, link: "painel.html",
    chave_unica: `resumo_${c.todayKey}`
  });
  return {falhas: ok ? 0 : 1};
}

export async function notifConflitos(c){
  const end7 = new Date(c.now.getTime() + 7 * 864e5).toISOString();
  const {data, error} = await c.sb.from("compromissos").select("id,titulo,inicio,fim")
    .gte("fim", c.now.toISOString()).lte("inicio", end7).neq("status", "cancelado").eq("dia_inteiro", false).order("inicio");
  if(error){ logErr("conflitos de agenda", error); return {falhas: 1}; }
  const evs = data || [];
  let falhas = 0;
  for(let i = 0; i < evs.length - 1; i++){
    const a = evs[i], b = evs[i + 1];
    if(new Date(b.inicio) < new Date(a.fim)){
      const ok = await saveNotif(c.sb, {
        user_id: c.user.id, tipo: "conflito", titulo: "Conflito de horário detectado",
        mensagem: `"${a.titulo}" sobrepõe "${b.titulo}" em ${c.fdt(b.inicio)}.`, link: "app.html",
        chave_unica: `conflito_${a.id}_${b.id}`
      });
      if(!ok) falhas++;
    }
  }
  return {falhas};
}

// Executa os 5 blocos de forma independente, respeitando as preferências do usuário (sem alterá-las).
export async function runNotificacoes(c){
  const p = c.prefs || {};
  const r = {};
  if(p.notif_lembretes !== false)   r.lembretes  = await guard("lembretes",          () => dispararLembretes(c));
  if(p.notif_atrasadas !== false)   r.atrasadas  = await guard("tarefas atrasadas",  () => notifTarefasAtrasadas(c));
  if(p.notif_vencimentos !== false) r.vencimentos = await guard("contas a vencer",   () => notifVencimentos(c));
  if(p.notif_resumo_diario !== false) r.resumo   = await guard("resumo diário",      () => notifResumoDiario(c));
  if(p.notif_conflitos !== false)   r.conflitos  = await guard("conflitos de agenda", () => notifConflitos(c));
  return r;
}
