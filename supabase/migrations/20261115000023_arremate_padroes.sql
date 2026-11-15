-- Padrões de anotação das folhas das ações no grupo. Cada dinâmica usa um padrão; o texto do padrão
-- vai junto para o leitor (modelo de visão) explicar como aquela folha é escrita.
create table public.arremate_padroes (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  descricao text not null default '',   -- resumo para a tela
  instrucoes text not null,             -- como ler a folha (vai para o leitor)
  ativo boolean not null default true,
  ordem int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.arremate_padroes enable row level security;
create policy arremate_padroes_adm on public.arremate_padroes for all using ((select is_admin())) with check ((select is_admin()));

alter table public.arremate_dinamicas add column padrao_id uuid references public.arremate_padroes(id) on delete set null;
create index on public.arremate_dinamicas (padrao_id);

insert into public.arremate_padroes (nome, descricao, ordem, instrucoes) values (
  'Padrão 1',
  'Uma cliente por linha: "Nome - 1 ampola Produto + 1 Produto ✓"',
  1,
  $p$Folha manuscrita, uma cliente por linha, no formato: "Nome da cliente - quantidade [ampola(s)] Produto", às vezes seguida de "+ quantidade Produto" na mesma linha, e uma marca de visto (✓) no fim.
Como ler:
- Uma linha com "+" tem mais de um produto: devolva UMA linha de venda para cada produto, repetindo o nome da cliente. Ex.: "Ana Lúcia - 1 ampola Glucanex + 1 Tirzedral" vira duas vendas da Ana Lúcia (1 Gluconex e 1 Tirzedral).
- O número antes do produto é a quantidade vendida. "1 ampola X", "2 ampola X", "2 X" e "1 ampolas X" significam essa quantidade da apresentação de 1 ampola do produto X. Escolha o item de "4 ampolas" só se a folha disser "4 ampolas", "caixa" ou "kit".
- Nomes de produto aparecem abreviados ou com erro de grafia. Exemplos vistos nesta folha: Glucanex/Gluconex/Glucaxe = Gluconex; Tirzidrae/Tirzedrae/Tirzidral/Tirzidroe = Tirzedral; Tirze/Tirzec = Tirzec; Lipoland/Lipalond/Land = Lipoland; TG = TG; TZ Gold/T2 Gold = TZ Gold. Se o produto não estiver entre os itens da dinâmica, deixe item_id vazio.
- Texto entre parênteses logo abaixo ou ao lado do nome (ex.: "Thalia (Ana Helena)") faz parte do nome da cliente: escreva "Thalia (Ana Helena)".
- "marcada" = true quando a linha tem o visto (✓) no fim; false quando não tem.
- "riscada" = true quando o nome ou a linha estiver riscado, rabiscado por cima ou claramente cancelado.
- Ignore números de página, títulos e o verso da folha aparecendo por transparência.$p$
);

update public.arremate_dinamicas set padrao_id = (select id from public.arremate_padroes where nome = 'Padrão 1') where padrao_id is null;
