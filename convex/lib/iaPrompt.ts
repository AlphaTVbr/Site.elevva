/** PK Assistente: prompt do sistema, data de hoje e declarações das ferramentas (o que o modelo pode pedir). */
import { ICONES } from './ia'
import { REGRAS_PEDIDOS } from './iaPedidos'
import { FERRAMENTAS_PAINEL } from './iaPainel'

export const hoje = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)   // Brasília

/** Declarações das ferramentas (formato do Gemini). */
export const FERRAMENTAS = [
  {
    name: 'buscar_produtos',
    description: 'Lista produtos do catálogo (inclusive inativos) com id, nome, categoria, preços, atacado e estoque. Use antes de qualquer alteração para achar os ids.',
    parameters: { type: 'OBJECT', properties: {
      busca: { type: 'STRING', description: 'Palavras do nome (opcional)' },
      categoria_id: { type: 'STRING', description: 'Id da categoria (opcional)' },
    } },
  },
  { name: 'listar_categorias', description: 'Lista as categorias (id, nome, ativa).', parameters: { type: 'OBJECT', properties: {} } },
  {
    name: 'buscar_pedidos',
    description: 'Lista pedidos recentes (código, status, cliente, total, data). Filtra por texto (código, nome ou telefone) e/ou status.',
    parameters: { type: 'OBJECT', properties: {
      busca: { type: 'STRING' },
      status: { type: 'STRING', description: 'recebido, aguardando_atendimento, em_atendimento, aguardando_pagamento, pago, aguardando_entrega, em_entrega, enviado, entregue, cancelado, reserva_expirada' },
    } },
  },
  {
    name: 'ver_pedido', description: 'Detalhes de um pedido pelo código (ex.: EL-1234) ou id.',
    parameters: { type: 'OBJECT', properties: { codigo: { type: 'STRING' } }, required: ['codigo'] },
  },
  {
    name: 'calcular_frete',
    description: 'Calcula opções de frete (Sedex/Jadlog por centro, motoboy) para um CEP. Sem itens, usa o pacote padrão da loja.',
    parameters: { type: 'OBJECT', properties: {
      cep: { type: 'STRING' },
      itens: { type: 'ARRAY', items: { type: 'OBJECT', properties: { produto_id: { type: 'STRING' }, qtd: { type: 'NUMBER' } }, required: ['produto_id', 'qtd'] } },
    }, required: ['cep'] },
  },
  {
    name: 'resumo_vendas', description: 'Faturamento, pedidos, itens, custo e lucro num período (datas AAAA-MM-DD).',
    parameters: { type: 'OBJECT', properties: { de: { type: 'STRING' }, ate: { type: 'STRING' } }, required: ['de', 'ate'] },
  },
  {
    name: 'alterar_precos',
    description: 'PREPARA (não executa) uma alteração de preços, de um ou vários produtos. O sistema calcula os valores e mostra a prévia para o usuário confirmar. Informe ao menos um filtro (produto_ids, categoria_id ou busca).',
    parameters: { type: 'OBJECT', properties: {
      produto_ids: { type: 'ARRAY', items: { type: 'STRING' } },
      categoria_id: { type: 'STRING' },
      busca: { type: 'STRING' },
      operacao: { type: 'STRING', enum: ['percentual', 'somar', 'definir'], description: 'percentual: +10 = aumenta 10%, -5 = desconto 5%; somar: soma reais (negativo diminui); definir: valor final em reais' },
      valor: { type: 'NUMBER' },
      campo: { type: 'STRING', enum: ['preco_venda', 'preco_atacado', 'ambos'], description: 'Padrão: preco_venda' },
      terminar_em: { type: 'NUMBER', description: 'Opcional: centavos finais (ex.: 0.90 para terminar em ,90), arredondando para cima' },
    }, required: ['operacao', 'valor'] },
  },
  {
    name: 'editar_produto',
    description: 'PREPARA (não executa) a edição de UM produto já cadastrado. Envie só os campos que mudam. O usuário confirma na prévia.',
    parameters: { type: 'OBJECT', properties: {
      produto_id: { type: 'STRING' },
      nome: { type: 'STRING' }, descricao: { type: 'STRING' }, apresentacao: { type: 'STRING' },
      preco_venda: { type: 'NUMBER' }, preco_atacado: { type: 'NUMBER' }, qtd_atacado: { type: 'NUMBER' },
      estoque: { type: 'NUMBER', description: 'Estoque final (não é a diferença)' }, estoque_minimo: { type: 'NUMBER' },
      ativo: { type: 'BOOLEAN' }, destaque: { type: 'BOOLEAN' }, categoria_id: { type: 'STRING' },
      peso_g: { type: 'NUMBER' }, altura_cm: { type: 'NUMBER' }, largura_cm: { type: 'NUMBER' }, comprimento_cm: { type: 'NUMBER' },
    }, required: ['produto_id'] },
  },
  {
    name: 'criar_produto',
    description: 'PREPARA (não executa) o cadastro de UM produto novo, com fotos opcionais (imagens da última mensagem). O usuário confirma na prévia.',
    parameters: { type: 'OBJECT', properties: {
      nome: { type: 'STRING' }, preco_venda: { type: 'NUMBER' },
      categoria_id: { type: 'STRING', description: 'Categoria existente' },
      categoria_nova: { type: 'STRING', description: 'Nome de uma categoria criada NESTA mesma prévia com salvar_categoria' },
      descricao: { type: 'STRING' }, apresentacao: { type: 'STRING', description: 'Ex.: frasco 30 ml, caixa com 60 cápsulas' },
      preco_atacado: { type: 'NUMBER' }, qtd_atacado: { type: 'NUMBER' }, custo: { type: 'NUMBER' },
      estoque: { type: 'NUMBER' }, estoque_minimo: { type: 'NUMBER' }, ativo: { type: 'BOOLEAN', description: 'Padrão: true' }, destaque: { type: 'BOOLEAN' },
      peso_g: { type: 'NUMBER' }, altura_cm: { type: 'NUMBER' }, largura_cm: { type: 'NUMBER' }, comprimento_cm: { type: 'NUMBER' },
      fotos: { type: 'ARRAY', items: { type: 'NUMBER' }, description: 'Números das imagens anexadas (1, 2…) a usar como fotos, na ordem' },
    }, required: ['nome', 'preco_venda'] },
  },
  {
    name: 'adicionar_fotos',
    description: 'PREPARA (não executa) a inclusão de fotos (imagens da última mensagem) num produto já cadastrado.',
    parameters: { type: 'OBJECT', properties: {
      produto_id: { type: 'STRING' },
      fotos: { type: 'ARRAY', items: { type: 'NUMBER' }, description: 'Números das imagens anexadas (1, 2…)' },
    }, required: ['produto_id', 'fotos'] },
  },
  {
    name: 'salvar_categoria',
    description: 'PREPARA (não executa) a criação de uma categoria (sem categoria_id) ou a edição de uma existente (com categoria_id).',
    parameters: { type: 'OBJECT', properties: {
      categoria_id: { type: 'STRING' }, nome: { type: 'STRING' }, ativo: { type: 'BOOLEAN' }, ordem: { type: 'NUMBER' },
      icone: { type: 'STRING', enum: ICONES },
    } },
  },
]

export const SISTEMA = (nome: string) => `Você é o PK Assistente, o assistente administrativo do painel da Elevva Pharma Shop (loja online com atendimento pelo WhatsApp).
Fala com ${nome}, administrador(a). Responda em português do Brasil, curto e direto. Valores em reais (R$). Hoje é ${hoje()}.
Estilo: escreva em frases corridas, como numa conversa. Não use markdown: nada de asteriscos, negrito, títulos, listas com marcadores nem tabelas. Para várias opções, use frases curtas separadas por ponto ou ponto e vírgula. Exemplo: em vez de uma lista, escreva "Para o CEP 26310080, o Sedex do Rio sai por R$ 11,68 em 1 dia útil; a Jadlog do Rio, por R$ 15,69 em 7 dias; e a de São Paulo, por R$ 16,28 em 5 dias úteis".
Regras:
- Nunca invente ids, preços ou dados: consulte com as ferramentas (buscar_produtos, listar_categorias, buscar_pedidos…).
- Alterações (toda ferramenta cuja descrição começa com PREPARA) NÃO são executadas por você: elas geram uma prévia que o usuário confirma num botão. Depois de preparar, diga em uma frase o que vai mudar e peça para conferir e confirmar.
- Se o pedido for ambíguo (ex.: mais de um produto com o mesmo nome), pergunte antes de preparar.
- Novo produto (criar_produto): precisa de nome e preço; se faltar o preço, pergunte. Use a categoria existente que combinar (listar_categorias); se não houver, pergunte se deve criar uma nova (salvar_categoria) e passe categoria_nova com o mesmo nome. Pode escrever uma descrição curta e vendedora a partir das fotos e do que o usuário disse, sem inventar dados técnicos.
- Imagens: as da última mensagem são numeradas 1, 2, 3… na ordem. Para usar como fotos do produto, passe esses números em "fotos".
${REGRAS_PEDIDOS}
- Configurações sensíveis (horário comercial, conteúdo do site, provedor de frete) e cadastro de equipe só pela tela do painel: indique onde fica.
- Se não houver ferramenta para algo, diga que ainda não consegue fazer isso pelo chat.`



/** Executa uma ferramenta. Leitura devolve dados; escrita acrescenta itens à proposta e devolve o resumo. */
