-- Vendas de Arremate: dinâmicas do grupo do WhatsApp (registro das folhas de papel).
-- Não mexe em estoque, pedidos, frete nem no site. Só ADM.

create table public.arremate_dinamicas (
  id uuid primary key default gen_random_uuid(),
  data date not null default (now() at time zone 'America/Sao_Paulo')::date,
  nome text not null check (length(btrim(nome)) between 2 and 80),
  status text not null default 'aberta' check (status in ('aberta', 'encerrada')),
  criado_por uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.arremate_itens (
  id uuid primary key default gen_random_uuid(),
  dinamica_id uuid not null references public.arremate_dinamicas(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  nome text not null,                       -- cópia do nome do produto (a venda não muda se o catálogo mudar)
  apelidos text[] not null default '{}',    -- como aparece na folha: "TG 1", "Tirz 4"...
  qtd_disponivel int not null default 1 check (qtd_disponivel >= 0),
  preco numeric(12,2) not null check (preco >= 0),  -- preço da dinâmica, nunca o do catálogo
  ordem int not null default 0,
  created_at timestamptz not null default now()
);
create index on public.arremate_itens (dinamica_id);
create index on public.arremate_itens (product_id);

create table public.arremate_folhas (
  id uuid primary key default gen_random_uuid(),
  dinamica_id uuid not null references public.arremate_dinamicas(id) on delete cascade,
  origem text not null default 'foto' check (origem in ('foto', 'manual')),
  foto_path text,                           -- foto original no armazenamento privado "arremates"
  foto_tipo text,
  foto_hash text unique,                    -- a mesma foto não entra duas vezes
  status text not null default 'enviada' check (status in ('enviada', 'lida', 'falhou', 'confirmada')),
  leitura jsonb,                            -- rascunho devolvido pelo modelo (não é venda)
  erro text,
  modelo text,
  confirmada_em timestamptz,
  confirmada_por uuid references public.profiles(id),
  criado_por uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index on public.arremate_folhas (dinamica_id);

create table public.arremate_vendas (
  id uuid primary key default gen_random_uuid(),
  dinamica_id uuid not null references public.arremate_dinamicas(id) on delete restrict,
  folha_id uuid references public.arremate_folhas(id) on delete restrict,
  item_id uuid not null references public.arremate_itens(id) on delete restrict,
  product_id uuid references public.products(id) on delete set null,
  produto_nome text not null,
  cliente text not null,
  qtd int not null check (qtd > 0),
  preco_unit numeric(12,2) not null,
  valor numeric(12,2) not null,
  linha_ref text not null unique,           -- identificador da linha: impede salvar a mesma linha duas vezes
  data date not null,
  criado_por uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index on public.arremate_vendas (data);
create index on public.arremate_vendas (dinamica_id);
create index on public.arremate_vendas (folha_id);
create index on public.arremate_vendas (item_id);

-- ---------- acesso: só ADM ----------
alter table public.arremate_dinamicas enable row level security;
alter table public.arremate_itens enable row level security;
alter table public.arremate_folhas enable row level security;
alter table public.arremate_vendas enable row level security;

create policy arremate_dinamicas_adm on public.arremate_dinamicas for all using ((select is_admin())) with check ((select is_admin()));
create policy arremate_itens_adm on public.arremate_itens for all using ((select is_admin())) with check ((select is_admin()));
create policy arremate_folhas_adm on public.arremate_folhas for all using ((select is_admin())) with check ((select is_admin()));
-- vendas: ADM só lê; gravar/excluir apenas pelas funções abaixo (preço recalculado no servidor)
create policy arremate_vendas_adm_le on public.arremate_vendas for select using ((select is_admin()));

-- fotos: armazenamento privado, só ADM
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('arremates', 'arremates', false, 15728640, array['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "arremates adm le" on storage.objects for select to authenticated using (bucket_id = 'arremates' and (select is_admin()));
create policy "arremates adm envia" on storage.objects for insert to authenticated with check (bucket_id = 'arremates' and (select is_admin()));
create policy "arremates adm apaga" on storage.objects for delete to authenticated using (bucket_id = 'arremates' and (select is_admin()));

-- ---------- confirmação: grava as linhas da prévia ----------
-- p_linhas: [{ "ref": "...", "item_id": "...", "cliente": "...", "qtd": 2 }, ...]
-- O valor é SEMPRE qtd × preço do item da dinâmica (o que vier da tela é ignorado).
create or replace function public.arremate_confirmar(p_folha uuid, p_linhas jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  f arremate_folhas; d arremate_dinamicas; l jsonb; it arremate_itens;
  v_qtd int; v_cli text; v_ref text; n int := 0; total numeric(12,2) := 0;
begin
  if not is_admin() then raise exception 'Apenas ADM'; end if;
  select * into f from arremate_folhas where id = p_folha for update;
  if not found then raise exception 'Folha não encontrada'; end if;
  if f.status = 'confirmada' then raise exception 'Esta folha já foi confirmada. As vendas dela já estão salvas.'; end if;
  select * into d from arremate_dinamicas where id = f.dinamica_id;
  if jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'Nenhuma linha para salvar'; end if;

  for l in select * from jsonb_array_elements(p_linhas) loop
    v_ref := nullif(btrim(l ->> 'ref'), '');
    v_cli := nullif(btrim(regexp_replace(coalesce(l ->> 'cliente', ''), '\s+', ' ', 'g')), '');
    v_qtd := (l ->> 'qtd')::int;
    if v_ref is null then raise exception 'Linha sem identificador'; end if;
    if v_cli is null then raise exception 'Informe o nome do cliente em todas as linhas'; end if;
    if v_qtd is null or v_qtd < 1 then raise exception 'Quantidade inválida para %', v_cli; end if;
    select * into it from arremate_itens where id = (l ->> 'item_id')::uuid and dinamica_id = d.id;
    if not found then raise exception 'Produto não escolhido (ou de outra dinâmica) na linha de %', v_cli; end if;

    insert into arremate_vendas (dinamica_id, folha_id, item_id, product_id, produto_nome, cliente, qtd, preco_unit, valor, linha_ref, data, criado_por)
    values (d.id, f.id, it.id, it.product_id, it.nome, v_cli, v_qtd, it.preco, round(it.preco * v_qtd, 2), f.id || ':' || v_ref, d.data, auth.uid());
    n := n + 1; total := total + round(it.preco * v_qtd, 2);
  end loop;

  update arremate_folhas set status = 'confirmada', confirmada_em = now(), confirmada_por = auth.uid() where id = f.id;
  insert into audit_log (ator_id, ator_nome, acao, entidade, entidade_id, depois)
  values (auth.uid(), my_name(), 'arremate_confirmado', 'arremate', d.id::text, jsonb_build_object('dinamica', d.nome, 'linhas', n, 'total', total));
  return jsonb_build_object('linhas', n, 'total', total);
exception when unique_violation then
  raise exception 'Esta linha já foi salva antes (duplicidade). Nada foi gravado.';
end $$;
revoke all on function public.arremate_confirmar(uuid, jsonb) from public, anon;
grant execute on function public.arremate_confirmar(uuid, jsonb) to authenticated;

-- excluir uma linha confirmada (correção posterior), com registro no histórico
create or replace function public.arremate_excluir_venda(p_venda uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v arremate_vendas;
begin
  if not is_admin() then raise exception 'Apenas ADM'; end if;
  delete from arremate_vendas where id = p_venda returning * into v;
  if not found then raise exception 'Venda não encontrada'; end if;
  insert into audit_log (ator_id, ator_nome, acao, entidade, entidade_id, antes)
  values (auth.uid(), my_name(), 'arremate_venda_excluida', 'arremate', v.dinamica_id::text,
          jsonb_build_object('cliente', v.cliente, 'produto', v.produto_nome, 'qtd', v.qtd, 'valor', v.valor, 'data', v.data));
end $$;
revoke all on function public.arremate_excluir_venda(uuid) from public, anon;
grant execute on function public.arremate_excluir_venda(uuid) to authenticated;

-- ---------- dashboard: arremates do dia, separados do site ----------
do $$ declare d text := pg_get_functiondef('public.dashboard_stats()'::regprocedure); begin
  if position('arremate_hoje' in d) > 0 then return; end if;
  if position(E'  return r;\nend' in d) = 0 then raise exception 'dashboard_stats mudou: revisar'; end if;
  execute replace(d, E'  return r;\nend', E'  r := r || jsonb_build_object(\n'
    || E'    ''arremate_hoje'', coalesce((select sum(valor) from arremate_vendas where data = d), 0),\n'
    || E'    ''arremate_linhas_hoje'', (select count(*) from arremate_vendas where data = d),\n'
    || E'    ''arremate_dinamicas_hoje'', (select count(distinct dinamica_id) from arremate_vendas where data = d));\n'
    || E'  return r;\nend');
end $$;
