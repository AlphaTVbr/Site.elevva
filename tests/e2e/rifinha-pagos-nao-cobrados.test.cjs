// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
// Caso relatado: a pessoa reserva, a equipe marca como PAGO no painel, e depois ela reserva OUTRO número
// com o mesmo telefone. O Pix novo cobrava também os números já pagos. Agora cobra só o que falta.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright')
const B = E2E_BASE; const R = []; const ok = (n, c, x = '') => R.push([c ? 'OK ' : 'FALHA', n, x])
const PIX = { tipo: 'telefone', chave: '+5511948187124', recebedor: 'HELLEN NUNES', cidade: 'BRASIL', banco: 'Mercado Pago', contato_nome: 'Eduardo', contato_whatsapp: '5511959138332' }
;(async () => {
  const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: B })
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
  const tela = () => p.locator('section[role="status"]').first()
  const valor = async () => (await tela().innerText()).match(/Agora é só pagar\s*\n?\s*(R\$\s?[\d.,]+)/)?.[1]?.replace(/\s/g, ' ')
  const codigo = async () => { await p.getByRole('button', { name: /Copiar código Pix|Código copiado/ }).click(); await p.waitForTimeout(200); return p.evaluate(() => navigator.clipboard.readText()) }
  const valorNoPix = (pl) => pl.match(/54(\d{2})([\d.]+)/) && (() => { const m = pl.match(/54(\d{2})/); const i = pl.indexOf(m[0]); return pl.slice(i + 4, i + 4 + Number(m[1])) })()
  const reservar = async (nums) => {
    for (const n of nums) await p.getByRole('button', { name: new RegExp(`^Número ${String(n).padStart(2, '0')},`) }).click()
    await p.getByPlaceholder('Como você se chama?').fill('Bia Lima'); await p.getByPlaceholder('(00) 00000-0000').fill('21977776666')
    await p.getByRole('button', { name: /^Reservar/ }).click(); await p.waitForSelector('text=Números reservados!'); await p.waitForTimeout(700)
  }
  const marcarPago = (ns) => p.evaluate((ns) => { const k = 'elevva-demo-rifinha'; const l = JSON.parse(localStorage.getItem(k) || '[]'); localStorage.setItem(k, JSON.stringify(l.map((x) => ns.includes(x.numero) ? { ...x, pago: true, expira_em: null } : x))) }, ns)

  await p.goto(B + '/rifinha'); await p.evaluate((x) => { localStorage.clear(); localStorage.setItem('elevva-demo-rifinha-pix', JSON.stringify(x)) }, PIX); await p.reload(); await p.waitForSelector('text=Escolha seus números'); await p.waitForTimeout(800)

  // 1ª compra: 03 e 07 → R$ 40,00
  await reservar([3, 7])
  ok('R01 1ª reserva (03, 07) cobra R$ 40,00', (await valor()) === 'R$ 40,00', await valor())
  // a equipe marca os dois como pagos no painel
  await marcarPago([3, 7]); await p.waitForTimeout(11000)
  ok('R02 depois de marcado no painel: a tela mostra "Pagamento confirmado"', /Pagamento confirmado/.test(await tela().innerText()))
  // a pessoa volta e reserva mais um número com o mesmo telefone
  await p.getByRole('button', { name: 'Voltar para escolher mais números' }).click(); await p.waitForTimeout(600)
  ok('R03 aviso do topo: "Pagamento confirmado", sem valor a pagar', /Pagamento confirmado/.test(await p.getByRole('region', { name: 'Reserva aguardando pagamento' }).innerText()) && !/R\$/.test(await p.getByRole('region', { name: 'Reserva aguardando pagamento' }).innerText()))
  await reservar([12])
  const txt = await tela().innerText()
  ok('R04 BUG CORRIGIDO: o novo Pix cobra só o número novo (R$ 20,00), não R$ 60,00', (await valor()) === 'R$ 20,00', await valor())
  ok('R05 a tela nova mostra só o 12 (os pagos 03 e 07 não voltam para a cobrança)', /\b12\b/.test(txt) && !/\b03\b/.test(txt) && !/\b07\b/.test(txt), txt.replace(/\n/g, ' ').slice(0, 120))
  const pl = await codigo()
  ok('R06 o código Pix (copia e cola) tem o valor certo: 20.00', valorNoPix(pl) === '20.00', valorNoPix(pl))
  ok('R07 o relógio da reserva nova começa nos 5 minutos (não herda o prazo da compra antiga)', /0?[45]:\d\d/.test(txt), (txt.match(/\d:\d\d/) || [''])[0])
  ok('R08 a reserva nova não aparece como expirada', !/Reserva expirada/.test(txt))
  await p.screenshot({ path: E2E_OUT + 'rifinha_pagos_nao_cobrados.png' })

  // pagamento parcial: 2 números na mesma tela, a equipe marca só um → cobra só o outro
  await p.goto(B + '/rifinha'); await p.evaluate((x) => { localStorage.clear(); localStorage.setItem('elevva-demo-rifinha-pix', JSON.stringify(x)) }, PIX); await p.reload(); await p.waitForSelector('text=Escolha seus números'); await p.waitForTimeout(800)
  await reservar([20, 21]); await marcarPago([20]); await p.waitForTimeout(11000)
  const t2 = await tela().innerText()
  ok('R09 pagou 1 de 2: cobra só o que falta (R$ 20,00)', (await valor()) === 'R$ 20,00', await valor())
  ok('R10 avisa qual já está pago e qual falta', /já está pago/i.test(t2) && /Falta só o 21/.test(t2), t2.replace(/\n/g, ' ').slice(0, 200))
  ok('R11 código Pix do pagamento parcial: 20.00', valorNoPix(await codigo()) === '20.00')
  // e reserva mais um: junta o pendente (21) + o novo (22), sem o pago (20)
  await p.getByRole('button', { name: 'Voltar para escolher mais números' }).click(); await p.waitForTimeout(600)
  await reservar([22])
  const t3 = await tela().innerText()
  ok('R12 com um pendente e um novo: cobra os dois (21 e 22 = R$ 40,00), sem o pago', (await valor()) === 'R$ 40,00' && /21/.test(t3) && /22/.test(t3) && !/\b20\b/.test(t3.replace(/R\$\s?[\d.,]+/g, '')), (await valor()) + ' | ' + t3.replace(/\n/g, ' ').slice(0, 120))

  // compra normal (nada pago) continua juntando como antes
  await p.goto(B + '/rifinha'); await p.evaluate((x) => { localStorage.clear(); localStorage.setItem('elevva-demo-rifinha-pix', JSON.stringify(x)) }, PIX); await p.reload(); await p.waitForSelector('text=Escolha seus números'); await p.waitForTimeout(800)
  await reservar([30]); await p.getByRole('button', { name: 'Voltar para escolher mais números' }).click(); await p.waitForTimeout(600); await reservar([31])
  ok('R13 sem nada pago: mais números do mesmo telefone continuam no mesmo Pix (R$ 40,00)', (await valor()) === 'R$ 40,00', await valor())

  ok('R14 sem erros de console', errs.length === 0, errs.slice(0, 2).join('|'))
  await br.close(); console.log(R.map((r) => r.join(' | ')).join('\n')); console.log('TOTAL', R.length, 'FALHAS', R.filter((r) => r[0] === 'FALHA').length)
})().catch((e) => { console.log(R.map((r) => r.join(' | ')).join('\n')); console.error('ERRO', e.message.split('\n').slice(0, 8).join(' | ')); process.exit(1) })
