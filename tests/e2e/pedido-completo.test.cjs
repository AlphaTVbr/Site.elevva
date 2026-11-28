// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs=require('fs'); const AXE=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8'); const B=E2E_BASE;
const R = []; const ok = (n, c, x = '') => R.push([c ? 'OK ' : 'FALHA', n, x])
const nodes=async(p,regra)=>{ await p.evaluate(AXE); return p.evaluate(async(r)=>{const x=await axe.run(document,{runOnly:{type:'rule',values:[r]}}); return x.violations.flatMap(v=>v.nodes.map(n=>({html:n.html.slice(0,170), msg:(n.any[0]||n.all[0]||{}).message?.slice(0,130)})))},regra); };
;(async()=>{ const br=await chromium.launch(); const c=await br.newContext({viewport:{width:390,height:900}}); const p=await c.newPage(); const erros=[]; p.on('pageerror',e=>erros.push(e.message)); p.on('console',m=>{if(m.type()==='error'&&!/Failed to load|net::ERR/.test(m.text()))erros.push(m.text().slice(0,120))});
 try {
  await p.route('**/viacep.com.br/**',r=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({cep:'01001-000',logradouro:'Praça da Sé',bairro:'Sé',localidade:'São Paulo',uf:'SP',ibge:'3550308'})}));
  await p.route('**/brasilapi.com.br/**',r=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({cep:'01001000',street:'Praça da Sé',neighborhood:'Sé',city:'São Paulo',state:'SP'})}));
  await p.goto(B+'/'); await p.waitForSelector('a[href^="/p/"]'); await p.goto(B+(await p.locator('a[href^="/p/"]').first().getAttribute('href'))); await p.waitForTimeout(800);
  await p.getByRole('button',{name:/adicionar|carrinho|comprar/i}).first().click(); await p.waitForTimeout(500); await p.goto(B+'/checkout'); await p.waitForTimeout(1200);
  await p.getByLabel('Telefone (WhatsApp)').fill('11987654321'); await p.waitForTimeout(600); await p.getByLabel('Nome completo').fill('Cliente Teste QA'); await p.getByLabel('CEP').fill('01001000'); await p.waitForTimeout(2500);
  await p.locator('label:has-text("Número") input').fill('100'); await p.waitForTimeout(2500);
  for (let i=0;i<8;i++){ const prox=p.getByRole('button',{name:/^(Próximo|Pular|Pronto)/}).first(); if(await prox.count() && await prox.isVisible().catch(()=>false)) { await prox.click().catch(()=>{}); await p.waitForTimeout(400); } else break; }
  await p.getByRole('button',{name:/^Pix/}).first().click().catch(()=>{}); await p.waitForTimeout(500);
  const [rua, bairro, cidade] = [await p.getByLabel('Rua').inputValue(), await p.getByLabel('Bairro').inputValue(), await p.getByLabel('Cidade / UF').inputValue()];
  ok('CEP preenche rua, bairro e cidade', rua === 'Praça da Sé' && bairro === 'Sé' && cidade.includes('São Paulo'), JSON.stringify([rua, bairro, cidade]));
  const opcoes = await p.locator('[role=radiogroup][aria-label="Opções de entrega"] [role=radio]').count();
  // o radiogroup "Opções de entrega" só existe no checkout do caixa (staff); no checkout do cliente é outra tela. Só informativo.
  console.log('INFO opções de entrega no radiogroup do caixa (0 esperado no checkout do cliente):', opcoes);
  await p.getByRole('button',{name:/Finalizar pedido/}).last().click(); await p.waitForTimeout(3500);
  ok('finalizar leva à página do pedido', /\/pedido\//.test(p.url()), 'URL: '+p.url().replace(B,''));
  ok('sem erros de página durante o pedido', erros.length === 0, erros.length ? erros.join(' | ') : '');
  if(/\/pedido\//.test(p.url())){
    const t=(await p.locator('body').innerText()).replace(/\s+/g,' ');
    ok('tela de sucesso mostra WhatsApp', /WhatsApp/i.test(t), t.slice(120,300));
    const sucessoContraste = await nodes(p,'color-contrast');
    for (const n of sucessoContraste) ok('contraste (sucesso): '+n.html, false, n.msg);
    ok('contraste na tela de sucesso sem violações', sucessoContraste.length === 0);
  }
  // detalhes de acessibilidade
  const q=await c.newPage(); await q.goto(B+'/'); await q.waitForSelector('a[href^="/p/"]'); await q.waitForTimeout(800);
  const vitrine = await nodes(q,'color-contrast'); for(const n of vitrine) ok('vitrine contraste: '+n.html, false, n.msg); ok('vitrine sem violações de contraste', vitrine.length === 0);
  await q.goto(B+'/login'); await q.waitForSelector('text=Modo demonstração'); await q.click('button:has-text("Ana")'); await q.waitForTimeout(900);
  await q.goto(B+'/painel/config'); await q.waitForTimeout(1500);
  const semRotulo = await nodes(q,'label'); for(const n of semRotulo) ok('painel/config campo sem rótulo: '+n.html, false, n.msg); ok('painel/config: todos os campos com rótulo', semRotulo.length === 0);
  await q.goto(B+'/painel/relatorios'); await q.waitForTimeout(1500);
  const rolavel = await nodes(q,'scrollable-region-focusable'); for(const n of rolavel) ok('painel/relatorios área rolável sem teclado: '+n.html, false, n.msg); ok('painel/relatorios: áreas roláveis focáveis', rolavel.length === 0);
 } finally { await br.close(); }
 console.log(R.map((r)=>r.join(' | ')).join('\n')); console.log('TOTAL', R.length, 'FALHAS', R.filter((r)=>r[0]==='FALHA').length)
})().catch((e)=>{ console.log('ERRO', e.message.split('\n')[0]); process.exit(1) });
