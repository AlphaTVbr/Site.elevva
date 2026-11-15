-- Padrão 2 (caderno em colunas RS / SP) + coluna e observação guardadas em cada venda.
alter table public.arremate_vendas add column if not exists grupo text;   -- cabeçalho da coluna na folha (ex.: RS, SP)
alter table public.arremate_vendas add column if not exists obs text;     -- anotação da linha (ex.: sedex, "de 16")

insert into public.arremate_padroes (nome, descricao, ordem, instrucoes) values (
  'Padrão 2',
  'Caderno em colunas com cabeçalho (ex.: RS | SP): "Nome 1 TZ - 2 TG"',
  2,
  $p$Folha de caderno dividida em colunas por um traço vertical. Cada coluna tem um cabeçalho curto no topo (ex.: "RS", "SP").
Como ler:
- Leia a coluna da esquerda de cima para baixo, depois a da direita. Em "grupo", devolva o cabeçalho da coluna da linha (ex.: "RS" ou "SP").
- Cada linha: "Nome [-] quantidade PRODUTO", às vezes com mais produtos separados por "-" ou "+" (ex.: "Luana - 1 TZ - 2 TG", "Danielle 1 TZ - 1 Tirzec"). Devolva UMA linha de venda para cada produto, repetindo a cliente e o grupo.
- O número antes do produto é a quantidade vendida; use a apresentação de 1 ampola do produto, salvo se a folha disser "4 ampolas", "caixa" ou "kit".
- Os produtos vêm abreviados. Conhecidos: Glu = Gluconex; land/Land = Lipoland; TG = TG; Tirzec = Tirzec; "TZ Gold" é um produto diferente de "TZ". Para outras abreviações (ex.: "TZ", "kss"), use os apelidos dos itens da dinâmica; se nenhum item tiver esse apelido, deixe item_id vazio e escreva a abreviação em produto_lido.
- Texto depois do produto que não é outro produto (ex.: "de 16", "(sedex)") vai em "obs", não muda a quantidade nem o produto.
- Letras ou marcas soltas na margem (ex.: um "H" isolado) não são venda: ignore e, se estiverem na mesma linha de uma venda, escreva em "obs".
- Neste padrão não existe visto de conferência: devolva marcada = true em todas as linhas.
- "riscada" = true quando a linha estiver riscada por cima (ex.: um nome inteiro rabiscado).
- Ignore a data no canto superior, a marca do caderno e linhas em branco.$p$
) on conflict (nome) do nothing;

-- Padrão 1 também passa a usar "obs" para anotações soltas
update public.arremate_padroes set instrucoes = instrucoes || E'\n- Anotações que não são produto nem quantidade vão em "obs". "grupo" fica vazio neste padrão.'
where nome = 'Padrão 1' and instrucoes not like '%"obs"%';

-- confirmação passa a gravar grupo e obs da linha (o resto não muda: preço sempre o da dinâmica)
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

    insert into arremate_vendas (dinamica_id, folha_id, item_id, product_id, produto_nome, cliente, qtd, preco_unit, valor, linha_ref, data, criado_por, grupo, obs)
    values (d.id, f.id, it.id, it.product_id, it.nome, v_cli, v_qtd, it.preco, round(it.preco * v_qtd, 2), f.id || ':' || v_ref, d.data, auth.uid(),
            nullif(btrim(left(l ->> 'grupo', 40)), ''), nullif(btrim(left(l ->> 'obs', 200)), ''));
    n := n + 1; total := total + round(it.preco * v_qtd, 2);
  end loop;

  update arremate_folhas set status = 'confirmada', confirmada_em = now(), confirmada_por = auth.uid() where id = f.id;
  insert into audit_log (ator_id, ator_nome, acao, entidade, entidade_id, depois)
  values (auth.uid(), my_name(), 'arremate_confirmado', 'arremate', d.id::text, jsonb_build_object('dinamica', d.nome, 'linhas', n, 'total', total));
  return jsonb_build_object('linhas', n, 'total', total);
exception when unique_violation then
  raise exception 'Esta linha já foi salva antes (duplicidade). Nada foi gravado.';
end $$;
