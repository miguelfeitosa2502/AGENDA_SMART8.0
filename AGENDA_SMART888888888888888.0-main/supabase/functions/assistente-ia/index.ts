// Edge Function: assistente-ia.
// IA com fallback automático Gemini → Groq → Cloudflare Workers AI (ver ai.ts).
// Secrets (já criados no Supabase): GEMINI_API_KEY, GROQ_API_KEY, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID.
// Opcionais (não são segredos): GEMINI_MODEL, GROQ_MODEL, CLOUDFLARE_MODEL.
// REGRA: nenhuma IA grava dados. propor_mutacao apenas devolve uma proposta; o usuário confirma na tela.
import {createClient} from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {runAssistant,hasAnyProvider,AllProvidersFailed,type Msg,type ToolDef} from "./ai.ts";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const J=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...cors,"Content-Type":"application/json"}});
const str={type:"string"};
const TOOLS:ToolDef[]=[
{name:"consultar_agenda",description:"Lista compromissos do usuário entre duas datas ISO 8601.",parameters:{type:"object",properties:{inicio:str,fim:str},required:["inicio","fim"]}},
{name:"consultar_tarefas",description:"Lista tarefas do usuário. status opcional: pendente, em_andamento, concluida ou cancelada.",parameters:{type:"object",properties:{status:str}}},
{name:"consultar_financas",description:"Carteiras, categorias e movimentações de um mês (YYYY-MM).",parameters:{type:"object",properties:{mes_ano:str}}},
{name:"propor_mutacao",description:"Propõe criar, atualizar ou excluir. NUNCA executa: o usuário confirma na tela.",parameters:{type:"object",properties:{entidade:{type:"string",description:"compromisso, tarefa ou movimentacao"},operacao:{type:"string",description:"criar, atualizar ou excluir"},resumo:{type:"string",description:"O que será feito, em português"},id:{type:"string",description:"UUID do registro (atualizar/excluir)"},dados:{type:"object",description:"Campos do registro",properties:{titulo:str,descricao:str,local:str,inicio:str,fim:str,dia_inteiro:{type:"boolean"},status:str,prioridade:str,prazo:str,tipo:str,valor:{type:"number"},data_competencia:str,data_vencimento:str,carteira_id:str,categoria_id:str}}},required:["entidade","operacao","resumo"]}}
];
const ENTIDADES=["compromisso","tarefa","movimentacao"],OPERACOES=["criar","atualizar","excluir"];
// Modelos menores às vezes enviam null/"null"/"" para campos opcionais ou números como texto.
const limpa=(o:any):any=>{if(!o||typeof o!=="object"||Array.isArray(o))return{};const r:any={};for(const[k,v]of Object.entries(o))if(v!==null&&v!==undefined&&v!==""&&v!=="null")r[k]=v;return r};
const objArg=(v:any)=>{if(typeof v==="string"){try{v=JSON.parse(v)}catch{return{}}}return limpa(v)};
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 try{
  const env=(k:string)=>Deno.env.get(k);
  if(!hasAnyProvider(env))return J({error:"Nenhuma chave de IA configurada nos Secrets do Supabase (GEMINI_API_KEY, GROQ_API_KEY ou CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID)."},500);
  const auth=req.headers.get("Authorization");if(!auth)return J({error:"Não autenticado"},401);
  const sb=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:auth}}});
  const{data:{user},error:ae}=await sb.auth.getUser();if(ae||!user)return J({error:"Não autenticado"},401);
  const b=await req.json().catch(()=>({}));const msg=typeof b.mensagem==="string"?b.mensagem.trim().slice(0,2000):"";if(!msg)return J({error:"Mensagem vazia"},400);
  const tz=typeof b.fuso_horario==="string"?b.fuso_horario.slice(0,60):"America/Fortaleza";
  const messages:Msg[]=(Array.isArray(b.historico)?b.historico:[]).slice(-10).filter((m:any)=>m&&typeof m.conteudo==="string"&&m.conteudo).map((m:any):Msg=>m.papel==="assistant"?{role:"assistant",content:m.conteudo.slice(0,2000)}:{role:"user",content:m.conteudo.slice(0,2000)});
  while(messages[0]?.role==="assistant")messages.shift();
  messages.push({role:"user",content:msg});
  const system=`Você é o assistente do Agenda Smart. Responda sempre em português do Brasil, de forma curta e objetiva.
Agora: ${new Date().toISOString()} (UTC). Fuso do usuário: ${tz}. Converta horários locais para ISO com o fuso correto.
Nunca invente dados: use as ferramentas consultar_*. Para QUALQUER criação, edição ou exclusão (compromisso, tarefa ou movimentação) use SOMENTE propor_mutacao; o usuário confirma na tela.
REGRAS OBRIGATÓRIAS DE CONVERSA: quando o usuário demonstrar intenção de criar tarefa ou compromisso, mas ainda não tiver informado os dados necessários, NÃO chame propor_mutacao e NÃO apresente uma sugestão pronta. Faça uma pergunta objetiva para obter o próximo dado que falta, uma pergunta por mensagem. Para tarefa, obtenha pelo menos o título; pergunte também prazo e prioridade, sem presumir valores. Para compromisso/reunião, obtenha título/assunto, data, horário de início e duração ou horário de término; pergunte local se for relevante. Nunca invente data, horário, duração, título, local ou prioridade. Só chame propor_mutacao depois que os dados necessários tiverem sido informados pelo usuário; antes de propor, mostre um resumo fiel dos dados fornecidos. Se o usuário clicar em um botão de criar tarefa ou agendar reunião, interprete isso apenas como intenção de iniciar o cadastro, não como autorização para preencher campos ou criar um exemplo.
Peça o que faltar antes de propor.
Valores válidos: compromisso.status agendado|concluido|cancelado; tarefa.status pendente|em_andamento|concluida|cancelada; tarefa.prioridade baixa|media|alta|urgente; movimentacao.tipo receita|despesa|transferencia; movimentacao.status pago|pendente; valor sempre positivo; datas YYYY-MM-DD; compromisso exige titulo, inicio e fim em ISO.
Para registrar movimentação, consulte antes as finanças para usar carteira_id e categoria_id reais.`;

  let acao:any=null;
  // Consultas leem com o token do usuário (RLS). Falha no banco é devolvida à IA como {erro}, sem trocar de provedor.
  const execTool=async(name:string,raw:Record<string,unknown>):Promise<Record<string,unknown>>=>{
   const a=limpa(raw);
   if(name==="consultar_agenda"){if(!a.inicio||!a.fim)return{erro:"inicio e fim são obrigatórios"};const{data:r,error}=await sb.from("compromissos").select("id,titulo,inicio,fim,dia_inteiro,local,status").lt("inicio",String(a.fim)).gt("fim",String(a.inicio)).order("inicio").limit(100);return error?{erro:"Falha ao consultar a agenda."}:{compromissos:r||[]}}
   if(name==="consultar_tarefas"){let q=sb.from("tarefas").select("id,titulo,status,prioridade,prazo").order("prazo",{ascending:true,nullsFirst:false});if(a.status)q=q.eq("status",String(a.status));const{data:r,error}=await q.limit(50);return error?{erro:"Falha ao consultar tarefas."}:{tarefas:r||[]}}
   if(name==="consultar_financas"){const mes=/^\d{4}-\d{2}$/.test(String(a.mes_ano||""))?String(a.mes_ano):new Date().toISOString().slice(0,7);const[y,m]=mes.split("-").map(Number);const prox=new Date(Date.UTC(y,m,1)).toISOString().slice(0,10);
    const[c,ct,mv]=await Promise.all([sb.from("carteiras").select("id,nome,tipo,saldo_inicial"),sb.from("categorias_item").select("id,nome,escopo"),sb.from("movimentacoes").select("id,tipo,descricao,valor,data_competencia,data_vencimento,status,carteira_id,categoria_id").gte("data_competencia",mes+"-01").lt("data_competencia",prox).limit(200)]);
    if(c.error||ct.error||mv.error)return{erro:"Falha ao consultar finanças."};
    return{mes,carteiras:c.data||[],categorias:ct.data||[],movimentacoes:mv.data||[]}}
   if(name==="propor_mutacao"){ // NUNCA grava: apenas valida e guarda a proposta para o cartão de confirmação
    const ent=String(a.entidade||""),op=String(a.operacao||"");
    if(!ENTIDADES.includes(ent)||!OPERACOES.includes(op)||!a.resumo)return{erro:"Proposta inválida: informe entidade (compromisso|tarefa|movimentacao), operacao (criar|atualizar|excluir) e resumo."};
    const dados=objArg(a.dados);if(dados.valor!==undefined)dados.valor=Math.abs(Number(dados.valor))||undefined;
    acao={entidade:ent,operacao:op,resumo:String(a.resumo).slice(0,500),...(a.id?{id:String(a.id)}:{}),dados};
    return{status:"aguardando_confirmacao_usuario",mensagem:"Proposta registrada. Peça ao usuário para confirmar no cartão exibido."}}
   return{erro:"Ferramenta desconhecida: "+name};
  };

  const r=await runAssistant({system,messages,tools:TOOLS,env,execTool,maxRounds:5,timeoutMs:18000,deadlineMs:110000,
   log:(m,x)=>console.warn("[assistente-ia]",m,JSON.stringify(x||{}))});
  console.log("[assistente-ia] ok",r.provider,"rodadas",r.rounds,"tentativas",r.attempts.map(t=>t.provider+(t.ok?":ok":":"+(t.status||t.kind))).join(","));
  const texto=r.text.trim()||(acao?`Preparei a ação: **${acao.resumo}**. Confirme abaixo para aplicar.`:"Não consegui processar sua solicitação.");
  return J({resposta:texto,acao_pendente:acao,provedor:r.provider});
 }catch(err){
  if(err instanceof AllProvidersFailed){console.error("[assistente-ia] todos falharam",JSON.stringify(err.attempts));return J({error:"O assistente está temporariamente indisponível. Tente novamente em alguns minutos."},503)}
  console.error("[assistente-ia] erro interno",err instanceof Error?err.message:"desconhecido");
  return J({error:"Erro inesperado no assistente."},500);
 }
});
