import {sb} from "./supabase.js";
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)],app=new URL("painel.html",location.href).href;
const rec=location.hash.includes("type=recovery")||location.search.includes("redefinir");
const TXT={entrar:["Bem-vindo de volta","Entre para ver seus compromissos, tarefas e finanças do dia.","Criar conta","#cadastro"],cadastro:["Comece a organizar sua rotina","Crie sua conta e tenha calendário, tarefas, hábitos e finanças num só lugar.","Já tenho conta","#entrar"]};
function pane(){const h=rec?"redefinir":location.hash.slice(1)||"entrar",p=$("#f-"+h)?h:"entrar",t=TXT[p==="cadastro"?"cadastro":"entrar"];
 $$("form").forEach(f=>f.hidden=f.id!=="f-"+p);$$(".msg").forEach(m=>{m.textContent="";m.className="msg"});
 $("#lp-titulo").textContent=t[0];$("#lp-texto").textContent=t[1];$("#lp-alt").textContent=t[2];$("#lp-alt").setAttribute("href",t[3])}
addEventListener("hashchange",pane);pane();
if(!rec)sb.auth.getSession().then(({data})=>{if(data.session)location.replace(app)});
$$(".eye").forEach(b=>b.onclick=()=>{const i=b.parentElement.querySelector("input"),mostrar=i.type==="password";i.type=mostrar?"text":"password";b.classList.toggle("on",mostrar);b.setAttribute("aria-pressed",mostrar);b.setAttribute("aria-label",mostrar?"Ocultar senha":"Mostrar senha")});
const msg=e=>{const m=e?.message||"";return /invalid login/i.test(m)?"E-mail ou senha incorretos.":/not confirmed/i.test(m)?"Não foi possível entrar com esta conta. Tente novamente ou redefina a senha.":/already registered/i.test(m)?"Este e-mail já tem cadastro. Tente entrar.":/rate limit|too many/i.test(m)?"Muitas tentativas. Aguarde um pouco.":/session missing|expired|invalid.*token/i.test(m)?"O link expirou. Peça um novo em “Esqueci minha senha”.":/password/i.test(m)?"Senha fraca: use ao menos 8 caracteres.":/invalid email|valid email/i.test(m)?"E-mail inválido.":/fetch|network/i.test(m)?"Sem conexão. Verifique a internet.":(m||"Erro inesperado.")};
async function run(e,fn){e.preventDefault();const f=e.target,b=f.querySelector("[type=submit]"),o=f.querySelector(".msg");o.textContent="";o.className="msg";if(!f.checkValidity()){o.className="msg er";o.textContent=f.querySelector(":invalid")?.validationMessage||"Confira os campos.";return}b.disabled=true;try{await fn(o)}catch(x){o.className="msg er";o.textContent=msg(x)}b.disabled=false}
$("#f-entrar").onsubmit=e=>run(e,async()=>{const{error}=await sb.auth.signInWithPassword({email:$("#e-mail").value.trim(),password:$("#e-senha").value});if(error)throw error;location.replace(app)});
$("#f-cadastro").onsubmit=e=>run(e,async()=>{const nome=$("#c-nome").value.trim(),email=$("#c-mail").value.trim(),pw=$("#c-senha").value;
 if(nome.length<3)throw new Error("Informe seu nome completo.");if(pw!==$("#c-conf").value)throw new Error("As senhas não coincidem.");
 const{data,error}=await sb.auth.signUp({email,password:pw,options:{data:{name:nome}}});if(error)throw error;
 if(!data.session){const r=await sb.auth.signInWithPassword({email,password:pw});if(r.error)throw new Error("Não foi possível acessar agora. Tente entrar com seu e-mail e senha.")}
 location.replace(app)});
$("#f-recuperar").onsubmit=e=>run(e,async o=>{const{error}=await sb.auth.resetPasswordForEmail($("#r-mail").value.trim(),{redirectTo:new URL("login.html?redefinir=1",location.href).href});if(error)throw error;o.textContent="Se o e-mail existir, enviamos o link de recuperação."});
$("#f-redefinir").onsubmit=e=>run(e,async o=>{if($("#n-senha").value!==$("#n-conf").value)throw new Error("As senhas não coincidem.");const{error}=await sb.auth.updateUser({password:$("#n-senha").value});if(error)throw error;o.textContent="Senha atualizada. Entrando…";setTimeout(()=>location.replace(app),1000)});
