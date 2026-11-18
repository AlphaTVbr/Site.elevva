// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
(async()=>{
 const br=await chromium.launch(); const ctx=await br.newContext({viewport:{width:390,height:900}}); const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 await p.goto(B+'/login'); await p.evaluate(()=>localStorage.clear()); await p.reload(); await p.waitForSelector('text=Modo demonstração'); await p.click('button:has-text("Ana")'); await p.waitForTimeout(1000);
 const rotas=[['/painel/dashboard','Faturamento no período'],['/painel/produtos','Produtos'],['/painel/pedidos','Pedidos'],['/rifinha-admin','Reservados'],['/painel/relatorios','Relat'],['/painel/config','Configura']];
 for (const [r,t] of rotas){ await p.goto(B+r); await p.waitForTimeout(1800); const txt=await p.locator('body').innerText(); ok('rota '+r+' mostra a tela certa', txt.includes(t), txt.replace(/\n/g,' ').slice(100,160)); }
 await p.goto(B+'/painel/produtos'); await p.waitForTimeout(1200); const novo=p.getByRole('button',{name:/Novo produto|Adicionar|Novo/}).first(); ok('produtos: tem botão de novo produto', await novo.count()>0);
 ok('sem erros de console no passeio', errs.length===0, errs.slice(0,3).join(' | '));
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n').slice(0,3).join(' | ')); process.exit(1)});
