// Gera supabase/seed.sql a partir de src/data/seed.js
import { writeFileSync } from 'node:fs'
import { SEED_CATEGORIES, SEED_PRODUCTS } from '../src/data/seed.js'

const q = (s) => `'${String(s).replace(/'/g, "''")}'`
let sql = '-- Gerado por scripts/gen-seed-sql.mjs — dados de exemplo\n'
for (const c of SEED_CATEGORIES)
  sql += `insert into public.categories (id, nome, slug, icone, ordem) values (${q(c.id)}, ${q(c.nome)}, ${q(c.slug)}, ${q(c.icone)}, ${c.ordem}) on conflict do nothing;\n`
for (const p of SEED_PRODUCTS) {
  const n = (v) => (v == null ? 'null' : typeof v === 'number' ? v : q(v))
  sql += `insert into public.products (id, category_id, nome, slug, descricao, apresentacao, preco_venda, qtd_atacado, preco_atacado, estoque, cor, destaque, ordem) values (${q(p.id)}, ${q(p.category_id)}, ${q(p.nome)}, ${q(p.slug)}, ${q(p.descricao)}, ${n(p.apresentacao)}, ${p.preco_venda}, ${n(p.qtd_atacado)}, ${n(p.preco_atacado)}, ${p.estoque}, ${q(p.cor)}, ${p.destaque}, ${p.ordem}) on conflict do nothing;\n`
  sql += `insert into public.product_costs (product_id, custo) values (${q(p.id)}, ${p.custo}) on conflict do nothing;\n`
}
writeFileSync(new URL('../supabase/seed.sql', import.meta.url), sql)
console.log('supabase/seed.sql gerado')
