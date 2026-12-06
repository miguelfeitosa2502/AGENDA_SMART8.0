import {sb} from "./supabase.js";
import {boot,$,esc,fdt,toast} from "./shell.js";

const user = await boot();
if(!user) throw new Error("sem sessão");

let rows = [];

async function load(){
  const {data, error} = await sb.from("historico_acoes").select("*").order("created_at", {ascending: false}).limit(200);
  if(error) toast("Erro ao carregar histórico: " + error.message, 1);
  rows = data || [];
  render();
}

function render(){
  const ent = $("#fh-ent").value;
  const orig = $("#fh-orig").value;
  const q = $("#fh-busca").value.trim().toLowerCase();

  const list = rows.filter(r =>
    (!ent || r.entidade === ent) &&
    (!orig || (r.origem || "usuario") === orig) &&
    (!q || (r.descricao || "").toLowerCase().includes(q))
  );

  $("#lista-hist").innerHTML = list.length ? list.map(r => `
    <div class="rowi">
      <div class="grow">
        <div><b>${esc(r.descricao || r.tipo)}</b></div>
        <small>${fdt(r.created_at)} · Entidade: <b>${esc(r.entidade)}</b> · Ação: ${esc(r.tipo)}</small>
      </div>
      <span class="badge">${r.origem === "ia" ? "✨ Assistente IA" : "👤 Usuário"}</span>
    </div>
  `).join("") : '<p class="vazio">Nenhum registro encontrado.</p>';
}

$("#fh-ent").onchange = $("#fh-orig").onchange = $("#fh-busca").oninput = render;
await load();
