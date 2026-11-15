// Gestão de vendedores (só ADM): criar, ativar/desativar, remover (soft), redefinir senha.
// Usa a service role key, que existe APENAS no servidor (secret automático das Edge Functions).
import { createClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const URL = Deno.env.get('SUPABASE_URL')!
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const authHeader = req.headers.get('Authorization') ?? ''
    const userClient = createClient(URL, ANON, { global: { headers: { Authorization: authHeader } } })
    const { data: isAdmin } = await userClient.rpc('is_admin')
    if (!isAdmin) return json({ error: 'Apenas ADM' }, 403)
    const { data: me } = await userClient.auth.getUser()

    const admin = createClient(URL, SERVICE)
    const body = await req.json()
    const audit = (acao: string, id: string, antes: unknown, depois: unknown) =>
      admin.from('audit_log').insert({
        ator_id: me.user?.id, ator_nome: me.user?.email, acao, entidade: 'vendedor', entidade_id: id, antes, depois,
      })

    switch (body.action) {
      case 'create': {
        const { email, password, nome, whatsapp, role } = body
        if (!email || !password || password.length < 8) return json({ error: 'E-mail e senha (mín. 8) obrigatórios' }, 400)
        const { count } = await admin.from('profiles').select('id', { count: 'exact', head: true })
          .eq('role', 'vendedor').is('removido_em', null)
        if ((role ?? 'vendedor') === 'vendedor' && (count ?? 0) >= 4) return json({ error: 'Limite de 4 vendedores atingido' }, 400)
        const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { nome } })
        if (error) return json({ error: error.message }, 400)
        await admin.from('profiles').update({ nome, whatsapp, role: role ?? 'vendedor', ativo: true }).eq('id', data.user.id)
        await audit('adicionar_vendedor', data.user.id, null, { nome, email, role: role ?? 'vendedor' })
        return json({ id: data.user.id })
      }
      case 'set_active': {
        const { id, ativo } = body
        await admin.auth.admin.updateUserById(id, { ban_duration: ativo ? 'none' : '876000h' })
        await admin.from('profiles').update({ ativo }).eq('id', id)
        await audit(ativo ? 'reativar_vendedor' : 'desativar_vendedor', id, null, { ativo })
        return json({ ok: true })
      }
      case 'remove': {
        // Remoção preserva o histórico de vendas: bloqueia o login e marca como removido.
        const { id } = body
        if (id === me.user?.id) return json({ error: 'Você não pode remover a si mesmo' }, 400)
        const { data: p } = await admin.from('profiles').select('nome,email').eq('id', id).single()
        await admin.auth.admin.updateUserById(id, { ban_duration: '876000h' })
        await admin.from('profiles').update({ ativo: false, removido_em: new Date().toISOString() }).eq('id', id)
        await admin.from('push_subscriptions').delete().eq('user_id', id)
        await audit('remover_vendedor', id, p, { removido: true })
        return json({ ok: true })
      }
      case 'update': {
        const { id, nome, whatsapp } = body
        await admin.from('profiles').update({ nome, whatsapp }).eq('id', id)
        return json({ ok: true })
      }
      case 'reset_password': {
        const { id, password } = body
        if (!password || password.length < 8) return json({ error: 'Senha mín. 8 caracteres' }, 400)
        const { error } = await admin.auth.admin.updateUserById(id, { password })
        if (error) return json({ error: error.message }, 400)
        await audit('redefinir_senha', id, null, null)
        return json({ ok: true })
      }
      default:
        return json({ error: 'Ação inválida' }, 400)
    }
  } catch (e) {
    return json({ error: String(e) }, 500)
  }
})
