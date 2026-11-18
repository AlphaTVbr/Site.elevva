// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs=require('fs'); const AXE=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
(async()=>{
 const br=await chromium.launch(); const ctx=await br.newContext({viewport:{width:390,height:900},deviceScaleFactor:2,permissions:['clipboard-read','clipboard-write']});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())}); const S=E2E_OUT;
 await p.goto(B+'/rifinha'); await p.evaluate(()=>localStorage.clear()); await p.reload(); await p.waitForSelector('text=Escolha seus números');
 ok('P01 sem edição: página pública mostra os 3 prêmios padrão', (await p.locator('section[aria-label="Prêmios"] li').count())===3 && (await p.locator('section[aria-label="Prêmios"]').innerText()).includes('estoque'));
 await p.goto(B+'/login'); await p.waitForSelector('text=Modo demonstração'); await p.click('button:has-text("Ana")'); await p.waitForTimeout(800);
 await p.goto(B+'/rifinha-admin'); await p.waitForSelector('text=Editar prêmios');
 ok('A01 admin mostra os 3 prêmios padrão', (await p.locator('section:has(h2:text("Prêmios")) li').count())===3);
 await p.click('button:has-text("Editar prêmios")'); await p.waitForSelector('text=1º prêmio');
 ok('A02 editor traz 3 campos preenchidos', (await p.locator('input[placeholder^="Ex.:"]').count())===3 && (await p.locator('input[placeholder^="Ex.:"]').first().inputValue())==='a gente seleciona no site');
 await p.screenshot({path:S+'pr_edit.png'});
 await p.locator('input[placeholder^="Ex.:"]').nth(0).fill('um fone bluetooth');
 await p.locator('input[placeholder^="Ex.:"]').nth(1).fill('');
 await p.click('button:has-text("Salvar prêmios")'); ok('A03 campo vazio bloqueado com aviso', (await p.locator('[role=alert]').innerText()).includes('Preencha'));
 await p.locator('input[placeholder^="Ex.:"]').nth(1).fill('uma bolsa (a que estiver em estoque)');
 await p.locator('input[placeholder^="Ex.:"]').nth(2).fill('  um   perfume  ');
 await p.click('button:has-text("Adicionar prêmio")'); await p.locator('input[placeholder^="Ex.:"]').nth(3).fill('uma garrafa térmica');
 ok('A04 adicionar cria o 4º campo', (await p.locator('input[placeholder^="Ex.:"]').count())===4);
 await p.click('button:has-text("Adicionar prêmio")'); ok('A05 com 5 prêmios o botão adicionar some', (await p.locator('button:has-text("Adicionar prêmio")').count())===0 && (await p.locator('input[placeholder^="Ex.:"]').count())===5);
 await p.locator('input[placeholder^="Ex.:"]').nth(4).fill('abc'); await p.click('button[aria-label="Remover o 5º prêmio"]'); ok('A06 remover o 5º volta para 4', (await p.locator('input[placeholder^="Ex.:"]').count())===4 && (await p.locator('button:has-text("Adicionar prêmio")').count())===1);
 await p.evaluate(AXE); const ax=await p.evaluate(async()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}})).violations.map(v=>v.id+'('+v.nodes.length+')')); ok('A07 acessibilidade do editor (axe)', ax.length===0, ax.join(','));
 await p.click('button:has-text("Salvar prêmios")'); await p.waitForSelector('text=Prêmios salvos'); await p.waitForTimeout(600);
 const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('elevva-demo-rifinha-premios')));
 ok('A08 salvou limpo (espaços cortados), na ordem', JSON.stringify(saved)===JSON.stringify(['um fone bluetooth','uma bolsa (a que estiver em estoque)','um perfume','uma garrafa térmica']), JSON.stringify(saved));
 ok('A09 cartão do admin atualiza para 4 prêmios', (await p.locator('section:has(h2:text("Prêmios")) li').count())===4);
 await p.click('button:has-text("Copiar modelo")'); await p.waitForSelector('text=Copiado!'); const t=await p.evaluate(()=>navigator.clipboard.readText());
 ok('A10 modelo do grupo usa os prêmios novos (com 🏅 no 4º)', t.includes('🥇 1º PRÊMIO: um fone bluetooth') && t.includes('🥈 2º PRÊMIO: uma bolsa (a que estiver em estoque)') && t.includes('🥉 3º PRÊMIO: um perfume') && t.includes('🏅 4º PRÊMIO: uma garrafa térmica') && !t.includes('a gente seleciona'));
 ok('A11 resto do modelo intacto (valor, lista, frete)', t.includes('🎟️ VALOR: R$ 20,00 por número') && t.includes('LISTA DA RIFINHA – 40 NÚMEROS') && t.trim().endsWith('📦 Frete por conta do ganhador.'));
 await p.goto(B+'/rifinha'); await p.waitForSelector('text=Escolha seus números'); await p.waitForTimeout(600);
 const pub=await p.locator('section[aria-label="Prêmios"]').innerText();
 ok('P02 página pública mostra os 4 prêmios novos', (await p.locator('section[aria-label="Prêmios"] li').count())===4 && pub.includes('Um fone bluetooth') && pub.includes('4º prêmio') && pub.includes('Uma garrafa térmica'), pub.replace(/\n/g,' | ').slice(0,120));
 ok('P03 o texto antigo não aparece mais', !pub.includes('a gente seleciona'));
 await p.screenshot({path:S+'pr_pub.png'});
 await p.evaluate(AXE); const ax2=await p.evaluate(async()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}})).violations.map(v=>v.id+'('+v.nodes.length+')')); ok('P04 acessibilidade da página com 4 prêmios', ax2.length===0, ax2.join(','));
 // um prêmio só: sem botão remover
 await p.goto(B+'/rifinha-admin'); await p.waitForSelector('text=Editar prêmios'); await p.click('button:has-text("Editar prêmios")');
 for (const i of [3,2,1]) await p.click(`button[aria-label="Remover o ${i+1}º prêmio"]`);
 ok('A12 com 1 prêmio não dá para remover (mínimo 1)', (await p.locator('button[aria-label^="Remover o"]').count())===0);
 await p.locator('input[placeholder^="Ex.:"]').first().fill('x'); await p.click('button:has-text("Salvar prêmios")'); ok('A13 texto de 1 letra bloqueado', (await p.locator('[role=alert]').innerText()).includes('Preencha'));
 await p.locator('input[placeholder^="Ex.:"]').first().fill('a'.repeat(120)); ok('A14 limite de 120 caracteres no campo', (await p.locator('input[placeholder^="Ex.:"]').first().getAttribute('maxlength'))==='120');
 await p.click('button:has-text("Voltar ao padrão")'); ok('A15 "voltar ao padrão" restaura os 3 originais', (await p.locator('input[placeholder^="Ex.:"]').count())===3 && (await p.locator('input[placeholder^="Ex.:"]').nth(1).inputValue()).includes('estoque'));
 await p.click('button:has-text("Cancelar")'); await p.waitForTimeout(500); ok('A16 cancelar não grava', (await p.locator('section:has(h2:text("Prêmios")) li').count())===4);
 for (const w of [320,390,1280]) { await p.setViewportSize({width:w,height:900}); const sw=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]); ok(`L01 sem rolagem horizontal ${w}px`, sw[0]<=sw[1], sw.join('/')); }
 ok('Z01 sem erros de console', errs.length===0, errs.slice(0,2).join('|'));
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n').slice(0,3).join(' | ')); process.exit(1)});
