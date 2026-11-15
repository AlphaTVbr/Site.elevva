// Dados iniciais de EXEMPLO (modo demonstração e supabase/seed.sql).
// Troque pelos seus produtos reais pelo painel ADM › Produtos.

export const SEED_CATEGORIES = [
  { id: 'c0000000-0000-4000-8000-000000000001', nome: 'Suplementos', slug: 'suplementos', icone: 'pill', ordem: 1 },
  { id: 'c0000000-0000-4000-8000-000000000002', nome: 'Skincare', slug: 'skincare', icone: 'droplet', ordem: 2 },
  { id: 'c0000000-0000-4000-8000-000000000003', nome: 'Cabelo & Unhas', slug: 'cabelo-unhas', icone: 'sparkles', ordem: 3 },
  { id: 'c0000000-0000-4000-8000-000000000004', nome: 'Fitness', slug: 'fitness', icone: 'dumbbell', ordem: 4 },
  { id: 'c0000000-0000-4000-8000-000000000005', nome: 'Bem-estar', slug: 'bem-estar', icone: 'leaf', ordem: 5 },
]

// apresentação e preço por quantidade ("A partir de N: R$ X cada")
const EXTRAS = {
  'Colágeno Verisol 300 g': { apresentacao: 'Pote 300 g', qtd_atacado: 3, preco_atacado: 169.9 },
  'Ômega 3 Ultra 120 cáps.': { apresentacao: 'Frasco 120 cápsulas' },
  'Whey Protein Isolado 900 g': { apresentacao: 'Pote 900 g', qtd_atacado: 3, preco_atacado: 229.9 },
  'Creatina Monohidratada 300 g': { apresentacao: 'Pote 300 g', qtd_atacado: 3, preco_atacado: 124.9 },
  'Sérum Vitamina C 20%': { apresentacao: 'Frasco 30 ml', qtd_atacado: 2, preco_atacado: 134.9 },
  'Kit Spa Facial Ouro 24k': { apresentacao: 'Kit com 3 itens' },
}

const C = (n) => SEED_CATEGORIES[n].id
const P = (i) => `a0000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`

export const SEED_PRODUCTS = [
  [C(0), 'Colágeno Verisol 300 g', 'Peptídeos bioativos de colágeno para firmeza da pele, unhas e cabelo. Sabor frutas vermelhas.', 189.9, 85, 8, '#e9b949', true],
  [C(0), 'Ômega 3 Ultra 120 cáps.', 'Alta concentração de EPA e DHA, ultra purificado, sem retrogosto.', 159.9, 70, 10, '#f5cd6b', false],
  [C(0), 'Multivitamínico Mulher 60 cáps.', 'Fórmula completa com vitaminas e minerais para a rotina feminina.', 129.9, 52, 6, '#c026d3', false],
  [C(0), 'Magnésio Dimalato 120 cáps.', 'Magnésio de alta absorção para energia e recuperação muscular.', 99.9, 38, 2, '#a855f7', false],
  [C(1), 'Sérum Vitamina C 20%', 'Antioxidante de uso diário, uniformiza o tom e ilumina a pele.', 149.9, 60, 7, '#f59e0b', true],
  [C(1), 'Ácido Hialurônico Gel 30 ml', 'Hidratação intensa com efeito preenchedor imediato.', 119.9, 48, 5, '#9b30ff', false],
  [C(1), 'Protetor Solar FPS 60 Toque Seco', 'Alta proteção UVA/UVB, textura leve e acabamento matte.', 89.9, 34, 12, '#e9b949', false],
  [C(1), 'Retinol Night Cream 50 g', 'Renovação celular noturna com retinol encapsulado.', 179.9, 78, 1, '#7e22ce', true],
  [C(2), 'Biotina 10.000 mcg 90 cáps.', 'Suporte ao crescimento e fortalecimento de cabelo e unhas.', 79.9, 28, 9, '#f5cd6b', false],
  [C(2), 'Óleo Capilar Argan Gold 60 ml', 'Nutrição, brilho e controle do frizz sem pesar.', 109.9, 42, 4, '#c9962a', false],
  [C(2), 'Fortalecedor de Unhas 10 ml', 'Base fortalecedora com queratina e cálcio.', 49.9, 15, 15, '#d946ef', false],
  [C(3), 'Whey Protein Isolado 900 g', '27 g de proteína por dose, baixo carboidrato. Sabor baunilha.', 249.9, 140, 6, '#e9b949', true],
  [C(3), 'Creatina Monohidratada 300 g', 'Creatina pura micronizada para força e desempenho.', 139.9, 62, 8, '#a855f7', false],
  [C(3), 'Pré-treino Energy 300 g', 'Energia e foco para o treino. Sabor uva.', 169.9, 75, 3, '#c026d3', false],
  [C(4), 'Melatonina Sleep Gummies', 'Gomas para uma rotina de sono mais tranquila.', 89.9, 32, 10, '#9b30ff', false],
  [C(4), 'Chá Detox Premium 30 sachês', 'Blend de ervas para leveza e bem-estar diário.', 59.9, 20, 14, '#f5cd6b', false],
  [C(4), 'Ashwagandha 60 cáps.', 'Adaptógeno tradicional para equilíbrio e disposição.', 119.9, 46, 2, '#7e22ce', false],
  [C(4), 'Kit Spa Facial Ouro 24k', 'Máscara, sérum e esfoliante com partículas de ouro.', 229.9, 105, 1, '#e9b949', true],
].map(([category_id, nome, descricao, preco_venda, custo, estoque, cor, destaque], i) => ({
  ...EXTRAS[nome],
  id: P(i + 1),
  category_id,
  nome,
  slug: nome.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
  descricao,
  preco_venda,
  custo,
  estoque,
  cor,
  destaque,
  ordem: i,
}))
