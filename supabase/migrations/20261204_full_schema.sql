-- ============================================================================
-- AGENDA SMART - MIGRATION COMPLETA (FINANCEIRO, HÁBITOS, PRODUTIVIDADE,
-- CATEGORIAS/TAGS, NOTIFICAÇÕES, PERSONALIZAÇÃO, FUSO HORÁRIO E PERFIL)
-- ============================================================================

-- Extensões úteis
create extension if not exists "pgcrypto";

-- 1. PERFIS & PREFERÊNCIAS (Campos faltantes: foto_url, fuso_horario, tema, painel_widgets, notif_prefs)
alter table if exists public.perfis
  add column if not exists foto_url text,
  add column if not exists bio text,
  add column if not exists updated_at timestamptz default now();

alter table if exists public.preferencias
  add column if not exists fuso_horario text default 'America/Sao_Paulo',
  add column if not exists tema text default 'sistema', -- 'claro' | 'escuro' | 'sistema'
  add column if not exists painel_widgets jsonb default '["stats","hoje","proximos","tarefas","financeiro_resumo","habitos_hoje"]'::jsonb,
  add column if not exists notif_lembretes boolean default true,
  add column if not exists notif_atrasadas boolean default true,
  add column if not exists notif_resumo_diario boolean default true,
  add column if not exists notif_resumo_hora text default '08:00',
  add column if not exists notif_conflitos boolean default true,
  add column if not exists notif_vencimentos boolean default true;

-- 2. CATEGORIAS & TAGS PERSONALIZADAS (Para Compromissos, Tarefas e Financeiro)
create table if not exists public.categorias_item (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  escopo text not null check (escopo in ('geral','compromisso','tarefa','financeiro')),
  nome text not null,
  cor text not null default '#3D568F',
  icone text default 'tag',
  tipo_financeiro text check (tipo_financeiro in ('receita','despesa','ambos') or tipo_financeiro is null),
  limite_mensal numeric(12,2),
  created_at timestamptz default now()
);

create table if not exists public.tags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  nome text not null,
  cor text not null default '#3D568F',
  created_at timestamptz default now(),
  unique(user_id, nome)
);

-- Adicionar categoria_id e tags (text[]) em compromissos e tarefas
alter table if exists public.compromissos
  add column if not exists categoria_id uuid references public.categorias_item(id) on delete set null,
  add column if not exists tags text[] default '{}';

alter table if exists public.tarefas
  add column if not exists categoria_id uuid references public.categorias_item(id) on delete set null,
  add column if not exists tags text[] default '{}',
  add column if not exists ordem_kanban int default 0;

-- 3. FINANCEIRO INTEIRO
create table if not exists public.carteiras (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  nome text not null,
  tipo text not null default 'conta_corrente' check (tipo in ('conta_corrente','poupanca','carteira','cartao_credito','investimento')),
  saldo_inicial numeric(12,2) not null default 0,
  limite_credito numeric(12,2),
  dia_fechamento int,
  dia_vencimento int,
  cor text not null default '#3D568F',
  ativa boolean not null default true,
  created_at timestamptz default now()
);

create table if not exists public.movimentacoes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  carteira_id uuid references public.carteiras(id) on delete set null,
  carteira_destino_id uuid references public.carteiras(id) on delete set null,
  categoria_id uuid references public.categorias_item(id) on delete set null,
  projeto_id uuid references public.projetos(id) on delete set null,
  tipo text not null check (tipo in ('receita','despesa','transferencia')),
  descricao text not null,
  valor numeric(12,2) not null check (valor > 0),
  data_competencia date not null default current_date,
  data_vencimento date,
  data_pagamento date,
  status text not null default 'pago' check (status in ('pago','pendente','atrasado','cancelado')),
  recorrente boolean not null default false,
  frequencia text check (frequencia in ('semanal','mensal','anual') or frequencia is null),
  recorrencia_grupo_id uuid,
  parcela_atual int,
  parcela_total int,
  tags text[] default '{}',
  observacoes text,
  created_at timestamptz default now()
);

create table if not exists public.limites_financeiros (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mes_ano text not null, -- 'YYYY-MM'
  limite_geral numeric(12,2) not null default 0,
  created_at timestamptz default now(),
  unique(user_id, mes_ano)
);

create table if not exists public.metas_economia (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  nome text not null,
  valor_alvo numeric(12,2) not null check (valor_alvo > 0),
  valor_atual numeric(12,2) not null default 0,
  prazo date,
  cor text not null default '#3D568F',
  status text not null default 'ativa' check (status in ('ativa','concluida','pausada')),
  created_at timestamptz default now()
);

create table if not exists public.planejamento_compras (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item text not null,
  categoria_id uuid references public.categorias_item(id) on delete set null,
  valor_estimado numeric(12,2) not null default 0,
  prioridade text not null default 'media' check (prioridade in ('baixa','media','alta')),
  data_prevista date,
  comprado boolean not null default false,
  movimentacao_id uuid references public.movimentacoes(id) on delete set null,
  observacoes text,
  created_at timestamptz default now()
);

-- 4. HÁBITOS E METAS PESSOAIS
create table if not exists public.habitos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  nome text not null,
  descricao text,
  frequencia text not null default 'diario' check (frequencia in ('diario','dias_semana','semanal')),
  dias_semana int[] default '{0,1,2,3,4,5,6}',
  meta_semanal int default 7,
  cor text not null default '#3D568F',
  ativo boolean not null default true,
  created_at timestamptz default now()
);

create table if not exists public.habitos_registros (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  habito_id uuid not null references public.habitos(id) on delete cascade,
  data date not null default current_date,
  concluido boolean not null default true,
  created_at timestamptz default now(),
  unique(habito_id, data)
);

create table if not exists public.metas_pessoais (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  titulo text not null,
  descricao text,
  categoria text default 'Pessoal',
  unidade text default '%',
  valor_inicial numeric(12,2) not null default 0,
  valor_atual numeric(12,2) not null default 0,
  valor_alvo numeric(12,2) not null default 100,
  prazo date,
  cor text not null default '#3D568F',
  status text not null default 'ativa' check (status in ('ativa','concluida','arquivada')),
  created_at timestamptz default now()
);

-- 5. PRODUTIVIDADE: ANOTAÇÕES RÁPIDAS & SESSÕES POMODORO
create table if not exists public.notas_rapidas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  titulo text,
  conteudo text not null,
  cor text default '#FDFDF5',
  fixada boolean not null default false,
  tags text[] default '{}',
  updated_at timestamptz default now(),
  created_at timestamptz default now()
);

create table if not exists public.pomodoro_sessoes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tarefa_id uuid references public.tarefas(id) on delete set null,
  tipo text not null default 'foco' check (tipo in ('foco','pausa_curta','pausa_longa')),
  duracao_min int not null default 25,
  concluida_em timestamptz not null default now()
);

-- 6. NOTIFICAÇÕES & ALERTAS IN-APP
create table if not exists public.notificacoes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tipo text not null check (tipo in ('lembrete','atrasada','conflito','resumo_diario','vencimento','sistema')),
  titulo text not null,
  mensagem text not null,
  link text,
  chave_unica text,
  lida boolean not null default false,
  created_at timestamptz default now(),
  unique(user_id, chave_unica)
);

-- 7. GARANTIR TABELA ia_conversas
create table if not exists public.ia_conversas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  papel text not null check (papel in ('user','assistant','system','tool')),
  conteudo text not null,
  acao_pendente jsonb,
  created_at timestamptz default now()
);

-- ============================================================================
-- ROW LEVEL SECURITY (RLS) PARA TODAS AS TABELAS NOVAS
-- ============================================================================
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'categorias_item','tags','carteiras','movimentacoes',
    'limites_financeiros','metas_economia','planejamento_compras',
    'habitos','habitos_registros','metas_pessoais',
    'notas_rapidas','pomodoro_sessoes','notificacoes','ia_conversas'
  ] loop
    execute format('alter table public.%I enable row level security;', tbl);
    execute format('drop policy if exists "owner_all_%I" on public.%I;', tbl, tbl);
    execute format('create policy "owner_all_%I" on public.%I for all using (auth.uid() = user_id) with check (auth.uid() = user_id);', tbl, tbl);
  end loop;
end $$;
