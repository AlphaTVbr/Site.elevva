// Teste de navegador (Playwright), modo demonstração: área IA do painel (chat, prévia, confirmar). Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
(async()=>{
 const br=await chromium.launch()
 for (const [nome,vp] of [['celular',{width:390,height:844}],['computador',{width:1280,height:800}]]) {
  const ctx=await br.newContext({viewport:vp}); const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
  await p.goto(B+'/login'); await p.evaluate(()=>localStorage.clear()); await p.reload(); await p.waitForSelector('text=Modo demonstração'); await p.click('button:has-text("Ana")'); await p.waitForTimeout(800)
  await p.goto(B+'/painel/pk'); await p.waitForSelector('text=Exemplos do que dá para pedir')
  ok(nome+': página do PK Assistente abre com exemplos', true)
  if (nome==='computador') { ok(nome+': menu mostra "PK Assistente"', await p.locator('a[href="/painel/pk"]', { hasText: 'PK Assistente' }).count()>0)
    await p.goto(B+'/painel/ia'); await p.waitForTimeout(800); ok(nome+': endereço antigo /painel/ia leva ao /painel/pk', p.url().endsWith('/painel/pk'), p.url())
    await p.waitForSelector('text=Exemplos do que dá para pedir') }
  if (nome==='computador') ok(nome+': item PK Assistente no menu', await p.locator('a[href="/painel/pk"]').count()>0)
  const campo=p.getByLabel('Mensagem para o PK Assistente')
  await campo.fill('aumente 10% os preços'); await campo.press('Enter')
  await p.waitForSelector('text=Alterar preços (+10%) de 2 produtos')
  ok(nome+': prévia aparece com antes e depois', (await p.locator('table').innerText()).includes('R$ 110,00'))
  await p.getByRole('button',{name:/Confirmar/}).click(); await p.waitForSelector('text=Feito')
  ok(nome+': confirmar marca como feito', true)
  await campo.fill('cadastre o sérum'); await campo.press('Enter'); await p.waitForSelector('text=Cadastrar produto "Sérum Facial"')
  ok(nome+': prévia de cadastro mostra a foto', await p.locator('table img[alt="Foto do produto"]').count()===1)
  await campo.fill('registra o pedido do print'); await campo.press('Enter'); await p.waitForSelector('text=Registrar venda paga')
  ok(nome+': prévia de pedido sem coluna "Antes"', (await p.locator('table').last().locator('th').allInnerTexts()).join('|').toUpperCase()==='ITEM|VALOR')
  await campo.fill('oi'); await campo.press('Enter'); await p.waitForSelector('text=Modo demonstração: o PK')
  ok(nome+': resposta em texto', true)
  const largura=await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)
  ok(nome+': sem rolagem lateral', largura)
  await p.reload(); await p.waitForSelector('text=Alterar preços (+10%)')
  ok(nome+': conversa continua após recarregar', true)
  await p.getByRole('button',{name:/Nova conversa/}).click()
  ok(nome+': nova conversa limpa', await p.locator('text=Exemplos do que dá para pedir').count()===1)
  await p.screenshot({path:E2E_OUT+'painel-ia-'+nome+'.png'})
  ok(nome+': sem erros de console', errs.length===0, errs.slice(0,3).join(' | '))
  await ctx.close()
 }
 // vendedor não vê nem acessa
 const ctx=await br.newContext({viewport:{width:1280,height:800}}); const p=await ctx.newPage()
 await p.goto(B+'/login'); await p.evaluate(()=>localStorage.clear()); await p.reload(); await p.waitForSelector('text=Modo demonstração')
 const vend=p.locator('button:has-text("Vendedor"), button:has-text("Bruno"), button:has-text("Carlos")').first()
 if (await vend.count()) { await vend.click(); await p.waitForTimeout(800); await p.goto(B+'/painel/pk'); await p.waitForTimeout(1200)
   ok('vendedor: redirecionado para fora do PK Assistente', !p.url().includes('/painel/pk'), p.url())
   ok('vendedor: sem item PK Assistente no menu', await p.locator('a[href="/painel/pk"]').count()===0) }
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n').slice(0,3).join(' | ')); process.exit(1)});
