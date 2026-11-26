/**
 * Validação de arquivos enviados ao storage do Convex. O Convex entrega o arquivo com o Content-Type que o cliente declarou
 * (um HTML disfarçado serviria como página em *.convex.cloud), e a URL de envio não limita tipo nem tamanho.
 * Por isso conferimos DEPOIS do envio, antes de usar o arquivo: o que não passa é RECUSADO (nunca vira foto de produto,
 * imagem do site, folha nem avatar).
 *
 * LIMITE CONHECIDO: o arquivo recusado continua no storage (órfão). Não dá para apagá-lo aqui: o erro lançado desfaz a
 * transação inteira, inclusive a exclusão. Só a equipe consegue enviar arquivos, e nenhuma tela mostra o endereço de um
 * arquivo recusado. Limpeza periódica de órfãos fica como melhoria futura (exige conferir tudo que pode referenciar um arquivo).
 */
import { ConvexError } from 'convex/values'
import type { Id } from '../_generated/dataModel'
import type { MutationCtx } from '../_generated/server'

const TIPOS = /^image\/(jpeg|png|webp|gif|avif)$/i
export const MAX_IMAGEM_BYTES = 8 * 1024 * 1024   // 8 MB (o site já reduz as fotos antes de enviar)

export async function exigirImagem(ctx: MutationCtx, id: Id<'_storage'>) {
  const arq = await ctx.db.system.get(id)
  if (!arq) throw new ConvexError('Imagem inválida. Envie de novo.')
  if (!arq.contentType || !TIPOS.test(arq.contentType)) {
    throw new ConvexError('Arquivo não aceito. Envie uma imagem JPG, PNG, WebP, GIF ou AVIF.')
  }
  if (arq.size > MAX_IMAGEM_BYTES) throw new ConvexError('Imagem grande demais (máximo 8 MB).')
}
