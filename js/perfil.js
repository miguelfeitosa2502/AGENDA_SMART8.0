import {sb} from "./supabase.js";
import {boot,state,$,esc,toast,log} from "./shell.js";

const user = await boot();
if(!user) throw new Error("sem sessão");

let currentFoto = state.perfil?.foto_url || user.user_metadata?.avatar_url || user.user_metadata?.picture || "";
const currentNome = state.perfil?.nome || user.user_metadata?.name || user.email.split("@")[0];

$("#p-nome").value = currentNome;
$("#p-foto").value = currentFoto;
$("#p-bio").value = state.perfil?.bio || "";
$("#p-email").value = user.email;

function renderPreview(){
  const url = $("#p-foto").value.trim();
  const ini = ($("#p-nome").value.trim()[0] || "U").toUpperCase();
  $("#avatar-preview").innerHTML = /^(https:|data:image\/)/.test(url)
    ? `<img src="${esc(url)}" alt="" style="width:72px;height:72px;border-radius:50%;object-fit:cover;border:2px solid var(--bd)">`
    : `<span class="av" style="width:72px;height:72px;font-size:1.5rem">${esc(ini)}</span>`;
}
renderPreview();

$("#p-nome").oninput = renderPreview;
$("#p-foto").oninput = renderPreview;

// Redimensiona imagem localmente para avatar leve (256x256) e salva como Data URL ou Storage
$("#p-file").onchange = e => {
  const file = e.target.files?.[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const size = 256;
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      const minSide = Math.min(img.width, img.height);
      const sx = (img.width - minSide) / 2;
      const sy = (img.height - minSide) / 2;
      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
      $("#p-foto").value = canvas.toDataURL("image/jpeg", 0.85);
      renderPreview();
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
};

$("#form-perfil").onsubmit = async e => {
  e.preventDefault();
  const nome = $("#p-nome").value.trim();
  const foto_url = $("#p-foto").value.trim() || null;
  const bio = $("#p-bio").value.trim() || null;

  const {error} = await sb.from("perfis").upsert({
    id: user.id,
    nome,
    foto_url,
    bio,
    updated_at: new Date().toISOString()
  }, {onConflict: "id"});

  if(error) return toast("Erro ao atualizar perfil: " + error.message, 1);

  await sb.auth.updateUser({data: {name: nome, avatar_url: foto_url}});
  await log(user, "atualizar", "perfil", user.id, "Atualizou nome e foto do perfil");
  toast("Perfil atualizado! Recarregando menu...");
  setTimeout(() => location.reload(), 700);
};
