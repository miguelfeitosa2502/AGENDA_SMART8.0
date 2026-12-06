import {sb} from "./supabase.js";
import {boot,$,esc,col,toast,log,tzDateKey,fdate} from "./shell.js";

const user = await boot();
if(!user) throw new Error("sem sessão");

const last7 = Array.from({length: 7}, (_, i) => {
  const d = new Date(Date.now() - (6 - i) * 864e5);
  return {
    key: tzDateKey(d),
    label: d.toLocaleDateString("pt-BR", {weekday: "short"}).slice(0, 3)
  };
});

async function load(){
  const [hRes, rRes, mRes] = await Promise.all([
    sb.from("habitos").select("*").eq("ativo", true).order("created_at"),
    sb.from("habitos_registros").select("*").gte("data", last7[0].key),
    sb.from("metas_pessoais").select("*").order("created_at", {ascending: false})
  ]);

  const habs = hRes.data || [];
  const regs = rRes.data || [];
  const metas = mRes.data || [];

  $("#lista-habitos").innerHTML = habs.length ? habs.map(h => {
    const doneKeys = new Set(regs.filter(r => r.habito_id === h.id && r.concluido).map(r => r.data));
    const countWeek = last7.filter(d => doneKeys.has(d.key)).length;
    return `<div class="card-box" style="margin-bottom:.85rem">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.6rem">
        <div><i class="dot" style="background:${col(h.cor)}"></i><b>${esc(h.nome)}</b> <small>(${countWeek}/${h.meta_semanal} na semana)</small></div>
        <button class="btn red sm" data-del-hab="${h.id}">Arquivar</button>
      </div>
      <div class="hab-days">
        ${last7.map(d => {
          const ok = doneKeys.has(d.key);
          return `<button class="hab-day ${ok ? "ok" : ""}" style="--c:${col(h.cor)}" data-tog-h="${h.id}" data-dt="${d.key}">
            <span>${d.label}</span><b>${ok ? "✓" : d.key.slice(8)}</b>
          </button>`;
        }).join("")}
      </div>
    </div>`;
  }).join("") : '<p class="vazio">Nenhum hábito cadastrado ainda.</p>';

  $("#lista-metas").innerHTML = metas.length ? metas.map(m => {
    const span = Math.max(0.01, Number(m.valor_alvo) - Number(m.valor_inicial));
    const pct = Math.max(0, Math.min(100, Math.round(((Number(m.valor_atual) - Number(m.valor_inicial)) / span) * 100)));
    return `<div class="card-box" style="margin-bottom:.85rem">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <b><i class="dot" style="background:${col(m.cor)}"></i>${esc(m.titulo)}</b>
        <span class="badge">${pct}%</span>
      </div>
      <div class="prog" style="--c:${col(m.cor)}"><i style="width:${pct}%"></i></div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:.4rem">
        <small>${m.valor_atual} / ${m.valor_alvo} ${esc(m.unidade)}${m.prazo ? " · até " + fdate(m.prazo) : ""}</small>
        <div style="display:flex;gap:.35rem">
          <button class="btn sm" data-upd-meta="${m.id}" data-cur="${m.valor_atual}">Atualizar progresso</button>
          <button class="btn red sm" data-del-meta="${m.id}">Excluir</button>
        </div>
      </div>
    </div>`;
  }).join("") : '<p class="vazio">Nenhuma meta pessoal cadastrada.</p>';
}

$("#lista-habitos").onclick = async e => {
  const tog = e.target.closest("[data-tog-h]");
  if(tog){
    const hid = tog.dataset.togH, dt = tog.dataset.dt;
    const isOk = tog.classList.contains("ok");
    if(isOk){
      await sb.from("habitos_registros").delete().eq("habito_id", hid).eq("data", dt);
    } else {
      await sb.from("habitos_registros").upsert({user_id: user.id, habito_id: hid, data: dt, concluido: true}, {onConflict: "habito_id,data"});
    }
    return load();
  }
  const del = e.target.closest("[data-del-hab]");
  if(del){
    await sb.from("habitos").update({ativo: false}).eq("id", del.dataset.delHab);
    load();
  }
};

$("#lista-metas").onclick = async e => {
  const upd = e.target.closest("[data-upd-meta]");
  if(upd){
    const novo = prompt("Novo valor de progresso atual:", upd.dataset.cur);
    if(novo === null || novo === "") return;
    await sb.from("metas_pessoais").update({valor_atual: Number(novo)}).eq("id", upd.dataset.updMeta);
    toast("Progresso atualizado!");
    return load();
  }
  const del = e.target.closest("[data-del-meta]");
  if(del){
    await sb.from("metas_pessoais").delete().eq("id", del.dataset.delMeta);
    load();
  }
};

$("#btn-novo-hab").onclick = () => $("#dlg-hab").showModal();
$("#h-cancel").onclick = () => $("#dlg-hab").close();
$("#form-hab").onsubmit = async e => {
  e.preventDefault();
  await sb.from("habitos").insert({
    user_id: user.id,
    nome: $("#h-nome").value.trim(),
    meta_semanal: Number($("#h-meta").value || 7),
    cor: $("#h-cor").value
  });
  log(user, "criar", "habito", null, `Criou o hábito "${$("#h-nome").value.trim()}"`);
  toast("Hábito criado.");
  $("#dlg-hab").close();
  load();
};

$("#btn-nova-meta").onclick = () => $("#dlg-meta").showModal();
$("#m-cancel").onclick = () => $("#dlg-meta").close();
$("#form-meta").onsubmit = async e => {
  e.preventDefault();
  await sb.from("metas_pessoais").insert({
    user_id: user.id,
    titulo: $("#m-tit").value.trim(),
    valor_inicial: Number($("#m-ini").value || 0),
    valor_atual: Number($("#m-atu").value || 0),
    valor_alvo: Number($("#m-alv").value || 100),
    unidade: $("#m-uni").value.trim() || "%",
    prazo: $("#m-prz").value || null,
    cor: $("#m-cor").value
  });
  log(user, "criar", "meta", null, `Criou a meta "${$("#m-tit").value.trim()}"`);
  toast("Meta criada.");
  $("#dlg-meta").close();
  load();
};

await load();
