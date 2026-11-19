// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
// Jornadas mais intuitivas: Rifinha e Lista no menu do painel; barra "Continuar" na Rifinha;
// checkout sem "Próximo" sobrando, aviso curto na barra de baixo e "Cidade / UF" inteira.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs = require('fs'); const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
const B = E2E_BASE; const R = []; const ok = (n, c, x = '') => R.push([c ? 'OK ' : 'FALHA', n, x])
;(async () => {
  const br = await chromium.launch()
  const errs = []
  const nova = async (w = 390) => { const c = await br.newContext({ viewport: { width: w, height: 844 }, deviceScaleFactor: 2 }); const p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load|net::ERR/.test(m.text())) errs.push(m.text()) }); return p }
  const entrar = async (p, quem) => { await p.goto(B + '/login'); await p.waitForSelector('text=Modo demonstração'); await p.click(`button:has-text("${quem}")`); await p.waitForTimeout(1000) }

  // 1) painel: ADM acha a Rifinha e a Lista misteriosa pelo menu (celular e computador)
  let p = await nova()
  await entrar(p, 'Ana'); await p.goto(B + '/painel/dashboard'); await p.waitForTimeout(1200)
  const chipR = p.getByRole('link', { name: 'Rifinha', exact: true }), chipL = p.getByRole('link', { name: 'Lista misteriosa', exact: true })
  ok('J01 celular: menu do painel tem "Rifinha" e "Lista misteriosa"', (await chipR.count()) >= 1 && (await chipL.count()) >= 1)
  await chipR.first().click(); await p.waitForURL('**/rifinha-admin'); await p.waitForTimeout(900)
  ok('J02 "Rifinha" abre o painel da Rifinha', /Reservados/.test(await p.locator('body').innerText()))
  await p.getByRole('link', { name: 'Voltar ao painel' }).click(); await p.waitForTimeout(900)
  await p.getByRole('link', { name: 'Lista misteriosa', exact: true }).first().click(); await p.waitForURL('**/sorteio-admin'); await p.waitForTimeout(900)
  ok('J03 "Lista misteriosa" abre a lista do sorteio', /sorteio-admin$/.test(p.url()))
  await p.context().close()
  p = await nova(1280); await entrar(p, 'Ana'); await p.goto(B + '/painel/pedidos'); await p.waitForTimeout(1200)
  ok('J04 computador: menu lateral também tem os dois', (await p.locator('aside').getByRole('link', { name: 'Rifinha' }).count()) === 1 && (await p.locator('aside').getByRole('link', { name: 'Lista misteriosa' }).count()) === 1)
  await p.context().close()
  p = await nova(); await entrar(p, 'Bruno'); await p.goto(B + '/painel/pedidos'); await p.waitForTimeout(1200)
  ok('J05 vendedora não vê os atalhos de ADM', (await p.getByRole('link', { name: 'Rifinha', exact: true }).count()) === 0 && (await p.getByRole('link', { name: 'Lista misteriosa', exact: true }).count()) === 0)
  await p.context().close()

  // 2) Rifinha: barra "Continuar" quando o formulário está fora da tela
  p = await nova(); await p.goto(B + '/rifinha'); await p.waitForTimeout(1500)
  const barra = p.getByRole('region', { name: 'Números escolhidos' })
  ok('J06 sem número escolhido: sem barra', (await barra.count()) === 0)
  await p.getByRole('button', { name: /^Número 03,/ }).click(); await p.waitForTimeout(300)
  ok('J07 escolheu um número: a barra aparece com quantidade e valor', (await barra.count()) === 1 && /1 número · R\$\s?20,00/.test(await barra.innerText()), await barra.innerText().catch(() => ''))
  await p.getByRole('button', { name: /^Número 07,/ }).click(); await p.waitForTimeout(300)
  ok('J08 dois números: a barra soma (2 números · R$ 40,00) e mostra quais', /2 números · R\$\s?40,00/.test(await barra.innerText()) && /03.*07/.test(await barra.innerText()))
  const b = await barra.boundingBox(); ok('J09 a barra fica no rodapé, dentro da tela', !!b && b.y + b.height <= 844 && b.y > 600, JSON.stringify(b))
  await p.screenshot({ path: E2E_OUT + 'jornada_rifinha_barra.png' })
  await barra.getByRole('button', { name: /Continuar/ }).click(); await p.waitForTimeout(1200)
  const foco = await p.evaluate(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); return [e.tagName, e.getAttribute('placeholder'), r.top >= 0 && r.bottom <= innerHeight] })
  ok('J10 "Continuar" leva ao formulário e já põe o cursor no nome', foco[0] === 'INPUT' && /Como você se chama/.test(foco[1] || '') && foco[2] === true, JSON.stringify(foco))
  ok('J11 com o formulário na tela, a barra some (não fica duplicada)', (await barra.count()) === 0)
  await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(500)
  ok('J12 voltou para cima: a barra volta', (await barra.count()) === 1)
  await p.evaluate(AXE); const axR = await p.evaluate(async () => (await axe.run(document.querySelector('[aria-label="Números escolhidos"]'), { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } })).violations.map((v) => v.id))
  ok('J13 acessibilidade (axe) da barra', axR.length === 0, axR.join(','))
  for (const w of [320, 390]) { await p.setViewportSize({ width: w, height: 844 }); const sw = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); ok(`J14 rifinha sem rolagem horizontal ${w}px`, sw[0] <= sw[1], sw.join('/')) }
  await p.context().close()

  // 3) checkout: "Cidade / UF" inteira, aviso curto, sem "Próximo" depois de tudo preenchido
  p = await nova()
  await p.route('**/viacep.com.br/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cep: '20040-020', logradouro: 'Rua da Assembleia', bairro: 'Centro', localidade: 'Rio de Janeiro', uf: 'RJ', ibge: '3304557' }) }))
  await p.route('**/brasilapi.com.br/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cep: '20040020', street: 'Rua da Assembleia', neighborhood: 'Centro', city: 'Rio de Janeiro', state: 'RJ', location: { coordinates: { latitude: -22.9035, longitude: -43.1729 } } }) }))
  await p.route('**/nominatim.openstreetmap.org/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  await p.goto(B + '/'); await p.waitForSelector('a[href^="/p/"]'); await p.goto(B + await p.locator('a[href^="/p/"]').first().getAttribute('href')); await p.waitForTimeout(800)
  await p.getByRole('button', { name: /Adicionar/ }).first().click(); await p.waitForTimeout(400); await p.goto(B + '/checkout'); await p.waitForTimeout(1500)
  const aviso = async () => p.evaluate(() => { const el = [...document.querySelectorAll('.fixed.bottom-0 .truncate')][0]; return el ? [el.textContent, el.scrollWidth <= el.clientWidth] : null })
  const a1 = await aviso()
  ok('J15 barra de baixo: aviso curto, cabe inteiro (sem "…" cortando)', !!a1 && a1[1] === true && !/^Falta:/.test(a1[0]) && a1[0].length <= 40, JSON.stringify(a1))
  ok('J16 aviso do telefone fica "Confira o telefone"', !!a1 && a1[0] === 'Confira o telefone', a1 && a1[0])
  await p.getByLabel('Telefone (WhatsApp)').fill('21987654321'); await p.waitForTimeout(500); await p.getByLabel('Nome completo').fill('Maria Cliente')
  await p.getByLabel('CEP').fill('20040020'); await p.waitForTimeout(2500)
  const cid = await p.evaluate(() => { const l = [...document.querySelectorAll('label')].find((x) => /Cidade \/ UF/.test(x.textContent)); const i = l.querySelector('input') || l.parentElement.querySelector('input'); return [i.value, i.scrollWidth <= i.clientWidth + 1, Math.round(i.getBoundingClientRect().width)] })
  ok('J17 "Cidade / UF" aparece inteira no celular (Rio de Janeiro/RJ)', cid[0] === 'Rio de Janeiro/RJ' && cid[1] === true, JSON.stringify(cid))
  const num = p.locator('label:has-text("Número") input'); await num.click(); await p.waitForTimeout(200)
  ok('J18 faltando campo: o "Próximo" ainda ajuda', (await p.getByRole('button', { name: /^Próximo/ }).count()) === 1)
  await num.fill('100'); await p.waitForTimeout(2500)
  await p.getByLabel('Nome completo').click(); await p.waitForTimeout(300)
  ok('J19 tudo preenchido: o "Próximo" some ao editar um campo', (await p.getByRole('button', { name: /^(Próximo|Pular|Pronto)/ }).count()) === 0)
  await p.locator('body').click({ position: { x: 5, y: 300 } }); await p.evaluate(() => document.activeElement && document.activeElement.blur()); await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(600)
  const a2 = await aviso(); ok('J20 tudo preenchido: barra diz "Tudo pronto ✓"', !!a2 && /Tudo pronto/.test(a2[0]), JSON.stringify(a2))
  await p.screenshot({ path: E2E_OUT + 'jornada_checkout.png', fullPage: true })
  for (const w of [320, 390]) { await p.setViewportSize({ width: w, height: 844 }); const sw = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); ok(`J21 checkout sem rolagem horizontal ${w}px`, sw[0] <= sw[1], sw.join('/')) }

  ok('J22 sem erros de console', errs.length === 0, errs.slice(0, 2).join('|'))
  await br.close(); console.log(R.map((r) => r.join(' | ')).join('\n')); console.log('TOTAL', R.length, 'FALHAS', R.filter((r) => r[0] === 'FALHA').length)
})().catch((e) => { console.log(R.map((r) => r.join(' | ')).join('\n')); console.error('ERRO', e.message.split('\n').slice(0, 8).join(' | ')); process.exit(1) })
