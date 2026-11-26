import { afterEach, describe, expect, it, vi } from 'vitest'
import { chaveDeIp } from '../../worker/ip'
import worker from '../../worker/index'

describe('chaveDeIp: limite por IP não pode ser burlado trocando o final do IPv6', () => {
  it('IPv4 fica como está', () => expect(chaveDeIp('200.195.5.167')).toBe('200.195.5.167'))
  it('IPv6 vira o prefixo /64 (mesmo dono, endereços diferentes = mesma chave)', () => {
    const a = chaveDeIp('2804:14d:5c80:1234:aaaa:bbbb:cccc:dddd')
    const b = chaveDeIp('2804:14d:5c80:1234:1:2:3:4')
    expect(a).toBe('2804:014d:5c80:1234::/64')
    expect(b).toBe(a)
  })
  it('blocos /64 diferentes viram chaves diferentes', () => {
    expect(chaveDeIp('2804:14d:5c80:1234::1')).not.toBe(chaveDeIp('2804:14d:5c80:1235::1'))
  })
  it('entende "::" em qualquer posição', () => {
    expect(chaveDeIp('::1')).toBe('0000:0000:0000:0000::/64')
    expect(chaveDeIp('2001:db8::')).toBe('2001:0db8:0000:0000::/64')
    expect(chaveDeIp('2001:db8::8a2e:370:7334')).toBe('2001:0db8:0000:0000::/64')
    expect(chaveDeIp('2001:0db8:0:0:0:0:0:1')).toBe('2001:0db8:0000:0000::/64')
  })
  it('maiúsculas, espaços e zone id não mudam a chave', () => {
    expect(chaveDeIp(' 2001:DB8::1%eth0 ')).toBe(chaveDeIp('2001:db8::2'))
  })
  it('IPv4 dentro de IPv6 vale o IPv4', () => expect(chaveDeIp('::ffff:1.2.3.4')).toBe('1.2.3.4'))
  it('IPv4 no final de um IPv6 completo é entendido', () => expect(chaveDeIp('64:ff9b::1.2.3.4')).toBe('0064:ff9b:0000:0000::/64'))
  it('vazio continua vazio e formato inválido não quebra', () => {
    expect(chaveDeIp('')).toBe('')
    expect(chaveDeIp('1:2:3:4:5:6:7:8:9')).toBe('1:2:3:4:5:6:7:8:9')
    expect(chaveDeIp('a:b::c::d')).toBe('a:b::c::d')
  })
})

describe('Worker /api/*', () => {
  const chamadas: Request[] = []
  const env = () => ({
    ASSETS: { fetch: vi.fn(async () => new Response('arquivo do site')) },
    CONVEX_SITE: 'https://exemplo.convex.site',
    PROXY_SECRET: 'segredo-do-teste',
  })
  const post = (corpo: BodyInit = '{}', headers: Record<string, string> = {}, caminho = '/api/loja/cliente') =>
    new Request('https://elevvapharma.shop' + caminho, { method: 'POST', body: corpo, headers })

  afterEach(() => { vi.unstubAllGlobals(); chamadas.length = 0 })
  const falsoConvex = (resposta = new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } })) =>
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => { chamadas.push(new Request(url, init)); return resposta }))

  it('fora de /api/ entrega o arquivo do site', async () => {
    const e = env()
    const r = await worker.fetch(new Request('https://elevvapharma.shop/p/produto/'), e)
    expect(await r.text()).toBe('arquivo do site')
    expect(e.ASSETS.fetch).toHaveBeenCalledOnce()
  })
  it('só aceita POST em /api/', async () => {
    const r = await worker.fetch(new Request('https://elevvapharma.shop/api/loja/cliente'), env())
    expect(r.status).toBe(405)
  })
  it('sem segredo configurado devolve 500 e não chama o Convex', async () => {
    falsoConvex()
    const e = { ...env(), PROXY_SECRET: '' }
    expect((await worker.fetch(post(), e)).status).toBe(500)
    expect(chamadas).toHaveLength(0)
  })
  it('corpo acima de 64 KB devolve 413', async () => {
    falsoConvex()
    const r = await worker.fetch(post('x'.repeat(64 * 1024 + 1)), env())
    expect(r.status).toBe(413)
    expect(chamadas).toHaveLength(0)
  })
  it('repassa IP normalizado e segredo; ignora cabeçalhos de IP e segredo vindos do cliente', async () => {
    falsoConvex()
    await worker.fetch(post('{"telefone":"1"}', {
      'cf-connecting-ip': '2804:14d:5c80:1234:aaaa:bbbb:cccc:dddd',
      'x-elevva-ip': '9.9.9.9', 'x-elevva-secret': 'forjado', 'x-forwarded-for': '8.8.8.8',
      'content-type': 'application/json', authorization: 'Bearer token-da-equipe', cookie: 'a=b',
    }), env())
    expect(chamadas).toHaveLength(1)
    const h = chamadas[0].headers
    expect(chamadas[0].url).toBe('https://exemplo.convex.site/loja/cliente')
    expect(h.get('x-elevva-ip')).toBe('2804:014d:5c80:1234::/64')
    expect(h.get('x-elevva-secret')).toBe('segredo-do-teste')
    expect(h.get('authorization')).toBe('Bearer token-da-equipe')
    expect(h.get('x-forwarded-for')).toBeNull()
    expect(h.get('cookie')).toBeNull()
  })
  it('a resposta do Convex volta sem cache', async () => {
    falsoConvex(new Response('{"found":false}', { status: 200, headers: { 'content-type': 'application/json' } }))
    const r = await worker.fetch(post(), env())
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(await r.json()).toEqual({ found: false })
  })
})
