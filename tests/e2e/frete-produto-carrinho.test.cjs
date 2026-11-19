// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
// Frete mais fácil de achar: botão da tela inicial com texto claro, selo "Entregas" clicável,
// e "Calcular frete" na página do produto, na janela rápida do produto e no carrinho.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs = require('fs'); const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
const B = E2E_BASE; const R = []; const ok = (n, c, x = '') => R.push([c ? 'OK ' : 'FALHA', n, x])
const COORD = { '20040020': { latitude: -22.9035, longitude: -43.1729 }, '69010000': { latitude: -3.119, longitude: -60.0217 } }
;(async () => {
  const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); const p = await ctx.newPage()
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load|net::ERR/.test(m.text())) errs.push(m.text()) })
  let consultas = 0
  await p.route('**/brasilapi.com.br/api/cep/v2/*', (r) => { consultas++; const cep = r.request().url().split('/').pop(); const c = COORD[cep]; return r.fulfill({ status: c ? 200 : 404, contentType: 'application/json', body: JSON.stringify(c ? { cep, location: { coordinates: c } } : {}) }) })
  await p.route('**/nominatim.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))

  // 1) botão da tela inicial
  await p.goto(B + '/'); await p.waitForSelector('text=Visualizar catálogo'); await p.waitForTimeout(1500)
  const botao = p.getByRole('button', { name: /Calcular frete pelo CEP/ })
  ok('P01 botão diz "Calcular frete pelo CEP"', (await botao.count()) === 1)
  ok('P02 explica que não precisa fazer o pedido', /Sem precisar fazer o pedido/.test(await botao.innerText()))
  ok('P03 sem a seta para baixo (não parece menu)', (await botao.locator('svg.lucide-chevron-down').count()) === 0)
  ok('P04 com ícone de localização', (await botao.locator('svg.lucide-map-pin').count()) === 1)
  await p.screenshot({ path: E2E_OUT + 'frete_botao_home.png' })

  // 2) selo "Entregas" abre a cotação
  const selo = p.getByRole('button', { name: /ver o frete pelo CEP/ })
  ok('P05 o selo de entregas é clicável e mostra "Ver frete"', (await selo.count()) === 1 && /Ver frete/.test(await selo.innerText()))
  ok('P06 os outros selos continuam só informativos', (await p.locator('section button[aria-label*="ver o frete"]').count()) === 1)
  await p.evaluate(() => window.scrollTo(0, 0)); await selo.click(); await p.waitForTimeout(900)
  const foco = await p.evaluate(() => { const e = document.activeElement; const r = e?.getBoundingClientRect(); return [e?.id, r ? r.top >= 0 && r.bottom <= innerHeight : false] })
  ok('P07 tocar no selo abre o campo de CEP, focado e visível', foco[0] === 'frete-cep' && foco[1] === true && (await botao.getAttribute('aria-expanded')) === 'true', JSON.stringify(foco))
  await selo.click(); await p.waitForTimeout(400)
  const alt = await p.evaluate(() => Math.round(document.getElementById('frete-cep').getBoundingClientRect().height))
  ok('P07b o campo de CEP da tela inicial tem a altura certa (não fica achatado)', alt >= 44, String(alt))
  ok('P08 tocar de novo no selo não fecha (continua aberto)', (await botao.getAttribute('aria-expanded')) === 'true')
  await p.screenshot({ path: E2E_OUT + 'frete_selo_aberto.png' })

  // 3) janela rápida do produto (tela inicial)
  await p.goto(B + '/'); await p.waitForSelector('[aria-label^="Ver detalhes de"]'); await p.waitForTimeout(800)
  await p.locator('[aria-label^="Ver detalhes de"]').first().click(); await p.waitForTimeout(700)
  // a janela rápida é a única região de frete com campo de CEP (a do topo está fechada)
  const regDlg = p.getByRole('region', { name: 'Calcular frete' }).filter({ has: p.getByLabel('Digite o seu CEP') })
  ok('P09 janela rápida do produto tem "Calcular frete"', (await regDlg.count()) === 1)
  await regDlg.getByLabel('Digite o seu CEP').fill('20040020'); await regDlg.getByRole('button', { name: 'Calcular', exact: true }).click()
  await regDlg.getByText('Entrega por motoboy').waitFor({ timeout: 10000 })
  const tq = await regDlg.innerText()
  ok('P10 janela rápida: mostra o meio de envio (motoboy) e o aviso do WhatsApp', /Entrega por motoboy/.test(tq) && /cotado no WhatsApp/.test(tq))
  ok('P11 sem distância nem prazo e nada sobre produto', !/km/i.test(tq) && !/dias úteis/i.test(tq) && !/Valor para|unidade|itens do pedido/i.test(tq))
  await p.screenshot({ path: E2E_OUT + 'frete_janela_produto.png' })
  await p.keyboard.press('Escape'); await p.waitForTimeout(400)

  // 4) página do produto: CEP já preenchido com o que foi cotado antes; quantidade muda → resultado some
  await p.goto(B + (await p.locator('a[href^="/p/"]').first().getAttribute('href') || '/')); await p.waitForTimeout(1000)
  const reg = p.getByRole('region', { name: 'Calcular frete' })
  ok('P12 página do produto tem "Calcular frete"', (await reg.count()) === 1)
  const campo = reg.getByLabel('Digite o seu CEP')
  ok('P13 o CEP cotado antes já vem preenchido', (await campo.inputValue()) === '20040-020', await campo.inputValue())
  const antes = consultas
  ok('P14 não consulta sozinho ao abrir o produto (só quando o cliente toca em Calcular)', consultas === antes && !/Entrega por motoboy/.test(await reg.innerText()))
  await campo.fill('2004'); await reg.getByRole('button', { name: 'Calcular', exact: true }).click(); await p.waitForTimeout(300)
  ok('P15 CEP incompleto: pede os 8 números', /Digite os 8 números do CEP/.test(await reg.innerText()))
  await campo.fill('20040020'); await reg.getByRole('button', { name: 'Calcular', exact: true }).click(); await reg.getByText('Entrega por motoboy').waitFor({ timeout: 10000 })
  ok('P16 página do produto calcula o frete', true)
  const mais = p.getByRole('button', { name: 'Mais' })
  if (await mais.isEnabled()) { await mais.click(); await p.waitForTimeout(300); ok('P17 mudar a quantidade apaga o valor antigo', !/Entrega por motoboy/.test(await reg.innerText())) }
  else ok('P17 mudar a quantidade apaga o valor antigo (estoque de 1: não se aplica)', true)
  const lay = await p.evaluate(() => { const f = document.querySelector('[aria-label="Calcular frete"]'); const i = f.querySelector('input').getBoundingClientRect(); const b = f.querySelector('button[type=submit]').getBoundingClientRect(); return [Math.round(i.top), Math.round(b.top), Math.round(b.right), innerWidth] })
  ok('P18 campo e botão lado a lado, dentro da tela', Math.abs(lay[0] - lay[1]) <= 2 && lay[2] <= lay[3], lay.join(','))
  await p.screenshot({ path: E2E_OUT + 'frete_pagina_produto.png', fullPage: true })

  // 5) carrinho: cota os itens do carrinho
  await p.getByRole('button', { name: /Adicionar/ }).first().click(); await p.waitForTimeout(500)
  await p.goto(B + '/carrinho'); await p.waitForTimeout(1000)
  const regC = p.getByRole('region', { name: 'Calcular frete' })
  ok('P19 carrinho tem "Calcular frete pelo CEP" (no lugar de "calculado no próximo passo")', (await regC.count()) === 1 && (await p.getByText('Frete calculado no próximo passo').count()) === 0)
  ok('P20 CEP já preenchido no carrinho', (await regC.getByLabel('Calcular frete pelo CEP').inputValue()) === '20040-020')
  await regC.getByLabel('Calcular frete pelo CEP').fill('69010000'); await regC.getByRole('button', { name: 'Calcular', exact: true }).click()
  await regC.getByText('Frete a combinar com você').waitFor({ timeout: 10000 })
  ok('P21 carrinho: CEP longe → "Frete a combinar com você"', true)
  ok('P22 carrinho: só a cotação, nada sobre produto', !/Valor para|unidade|itens do pedido/i.test(await regC.innerText()))
  await p.getByRole('button', { name: 'Aumentar quantidade' }).first().click().catch(() => {}); await p.waitForTimeout(300)
  ok('P23 mudar o carrinho apaga o valor antigo', !/Frete a combinar/.test(await regC.innerText()) || !(await p.getByRole('button', { name: 'Aumentar quantidade' }).first().isEnabled()))
  ok('P24 "Finalizar pedido" continua no carrinho', (await p.getByRole('button', { name: 'Finalizar pedido' }).count()) === 1)
  await p.screenshot({ path: E2E_OUT + 'frete_carrinho.png', fullPage: true })
  await p.getByRole('button', { name: 'Finalizar pedido' }).click(); await p.waitForTimeout(1200)
  ok('P25 o CEP do carrinho segue para o checkout', (await p.getByLabel('CEP').inputValue()) === '69010-000', await p.getByLabel('CEP').inputValue())

  // acessibilidade e largura
  await p.evaluate(AXE)
  for (const [nome, url] of [['carrinho', '/carrinho'], ['produto', null], ['inicio', '/']]) {
    if (url) await p.goto(B + url); else { await p.goto(B + '/'); await p.waitForSelector('a[href^="/p/"]'); await p.goto(B + await p.locator('a[href^="/p/"]').first().getAttribute('href')) }
    await p.waitForTimeout(1200); await p.evaluate(AXE)
    const ax = await p.evaluate(async () => (await axe.run(document.querySelector('[aria-label="Calcular frete"]')?.closest('section') || document.body, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } })).violations.map((v) => v.id + '(' + v.nodes.length + ')'))
    ok(`P26 acessibilidade (axe) do frete: ${nome}`, ax.length === 0, ax.join(','))
    for (const w of [320, 390]) { await p.setViewportSize({ width: w, height: 844 }); const sw = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); ok(`P27 sem rolagem horizontal ${nome} ${w}px`, sw[0] <= sw[1], sw.join('/')) }
    await p.setViewportSize({ width: 390, height: 844 })
  }
  ok('P28 sem erros de console', errs.length === 0, errs.slice(0, 2).join('|'))
  await br.close(); console.log(R.map((r) => r.join(' | ')).join('\n')); console.log('TOTAL', R.length, 'FALHAS', R.filter((r) => r[0] === 'FALHA').length)
})().catch((e) => { console.log(R.map((r) => r.join(' | ')).join('\n')); console.error('ERRO', e.message.split('\n').slice(0, 8).join(' | ')); process.exit(1) })
