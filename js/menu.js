import {esc,svg,fdt} from "./shell.js";import {sb} from "./supabase.js";
let pop;export const closeMenu=()=>{pop?.remove();pop=null};
addEventListener("click",e=>{if(pop&&!pop.contains(e.target))closeMenu()},true);addEventListener("keydown",e=>{if(e.key==="Escape")closeMenu()});
export function openMenu(a,items,at){closeMenu();pop=document.createElement("div");pop.className="pop";pop.setAttribute("role","menu");
 pop.innerHTML=items.map(i=>i==="-"?"<hr>":`<button role="menuitem"${i.danger?' class="dng"':""}>${svg(i.ic)}<span>${esc(i.t)}</span></button>`).join("");
 const bs=pop.querySelectorAll("button");items.filter(i=>i!=="-").forEach((i,n)=>bs[n].onclick=()=>{closeMenu();i.fn()});
 document.body.append(pop);const r=at||a.getBoundingClientRect(),w=pop.offsetWidth,h=pop.offsetHeight;
 pop.style.left=Math.max(8,Math.min(r.right-w,innerWidth-w-8))+"px";pop.style.top=(r.bottom+h+8>innerHeight?Math.max(8,r.top-h-4):r.bottom+4)+"px";bs[0]?.focus()}
export const modal=html=>new Promise(res=>{const d=document.createElement("dialog");d.innerHTML=html;document.body.append(d);d.onclose=()=>{const f=d.returnValue==="ok"?new FormData(d.querySelector("form")):null;d.remove();res(f)};d.showModal()});
const btns='<div class="row end"><button value="cancel" formnovalidate class="btn">Cancelar</button><button value="ok" class="btn pri">Salvar</button></div>';
export const askDate=(t,v)=>modal(`<form method="dialog" class="fm"><h2>${esc(t)}</h2><input type="datetime-local" name="v" required value="${v}">${btns}</form>`).then(f=>f&&f.get("v"));
export const askSel=(t,o,cur)=>modal(`<form method="dialog" class="fm"><h2>${esc(t)}</h2><select name="v">${o.map(([v,l])=>`<option value="${esc(v)}"${v===cur?" selected":""}>${esc(l)}</option>`).join("")}</select>${btns}</form>`).then(f=>f&&f.get("v"));
export const askRem=async()=>{const v=await askSel("Configurar lembrete",[["0","No horário"],["15","15 minutos antes"],["60","1 hora antes"],["1440","1 dia antes"]],"60");return v===null?null:+v};
export async function showHist(ent,id,t){const{data,error}=await sb.from("historico_acoes").select("tipo,descricao,origem,created_at").eq("entidade",ent).eq("entidade_id",id).order("created_at",{ascending:false}).limit(30);
 await modal(`<form method="dialog" class="fm"><h2>Histórico — ${esc(t)}</h2>${error?'<p class="vazio">Não foi possível carregar.</p>':data.length?data.map(r=>`<div class="rowi"><div class="grow">${esc(r.descricao||r.tipo)}<br><small>${fdt(r.created_at)} · origem: ${esc(r.origem||"usuario")}</small></div></div>`).join(""):'<p class="vazio">Sem registros para este item.</p>'}<div class="row end"><button value="cancel" class="btn">Fechar</button></div></form>`)}
