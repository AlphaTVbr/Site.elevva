// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs=require('fs'); const S=E2E_OUT; const AXE=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
(async()=>{
 const br=await chromium.launch(); const ctx=await br.newContext({viewport:{width:390,height:900},deviceScaleFactor:2});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 await p.goto(B+'/login'); await p.evaluate(()=>localStorage.clear()); await p.reload(); await p.waitForSelector('text=Modo demonstração'); await p.click('button:has-text("Ana")'); await p.waitForTimeout(800);
 // dados: 2 números pagos/reservados na rifinha (demo)
 await p.goto(B+'/rifinha'); await p.waitForSelector('text=Escolha seus números');
 for (const n of [3,4]) await p.click(`button[aria-label="Número 0${n}, disponível"]`);
 await p.fill('input[autocomplete=name]','Teste Um'); await p.fill('input[type=tel]','(21) 97474-6670'); await p.getByRole('button',{name:/Reservar/}).click(); await p.waitForSelector('text=Números reservados!');
 // --- painel principal
 await p.goto(B+'/painel/dashboard'); await p.waitForSelector('text=Faturamento no período'); await p.waitForTimeout(1200);
 const bt=()=>p.getByRole('button',{name:/saldo/i});
 ok('D01 botão "Ocultar saldo" no painel principal', (await bt().getAttribute('aria-label'))==='Ocultar saldo' && (await bt().getAttribute('aria-pressed'))==='false');
 const txt0=await p.locator('main, body').first().innerText(); ok('D02 valores em reais visíveis por padrão', /R\$\s?\d/.test(txt0), (txt0.match(/R\$\s?[\d.,]+/)||[''])[0]);
 await p.screenshot({path:S+'sd_dash_on.png'});
 await bt().click(); await p.waitForTimeout(400);
 const txt1=await p.locator('body').innerText();
 ok('D03 ocultar: nenhum valor em reais aparece na tela', !/R\$\s?\d/.test(txt1), (txt1.match(/R\$\s?\d[\d.,]*/)||[''])[0]);
 ok('D04 aparece a máscara e o botão vira "Mostrar saldo"', txt1.includes('R$ ••••') && (await bt().getAttribute('aria-label'))==='Mostrar saldo' && (await bt().getAttribute('aria-pressed'))==='true');
 await p.screenshot({path:S+'sd_dash_off.png',fullPage:true});
 // passa o mouse no gráfico: tooltip também mascarado
 const svg=p.locator('svg').filter({has:p.locator('path')}).first(); const bb=await svg.boundingBox(); if(bb){await p.mouse.move(bb.x+bb.width*0.6,bb.y+bb.height*0.5); await p.waitForTimeout(300);} const t2=await p.locator('body').innerText(); ok('D05 tooltip do gráfico também não mostra valores', !/R\$\s?\d/.test(t2));
 // persiste e vale no painel da rifinha
 await p.reload(); await p.waitForSelector('text=Faturamento no período'); await p.waitForTimeout(800); ok('D06 continua oculto após recarregar', !/R\$\s?\d/.test(await p.locator('body').innerText()));
 await p.goto(B+'/rifinha-admin'); await p.waitForSelector('text=Reservados'); await p.waitForTimeout(800);
 const dd=await p.locator('section[aria-live=polite]').innerText(); ok('R01 rifinha admin herda a escolha: Recebido/A receber mascarados', dd.includes('Recebido') && (dd.match(/R\$ ••••/g)||[]).length===2 && !/R\$\s?\d/.test(dd), dd.replace(/\n/g,' '));
 ok('R02 contagem de reservados/pagos continua visível', /2\/40/.test(dd), '');
 await p.screenshot({path:S+'sd_rif_off.png'});
 await bt().click(); await p.waitForTimeout(300); const d2=await p.locator('section[aria-live=polite]').innerText(); ok('R03 mostrar saldo: A receber = R$ 40,00', /R\$\s?40,00/.test(d2) && /R\$\s?0,00/.test(d2), d2.replace(/\n/g,' '));
 await p.screenshot({path:S+'sd_rif_on.png'});
 await p.goto(B+'/painel/dashboard'); await p.waitForSelector('text=Faturamento no período'); ok('D07 mostrar na rifinha vale também no painel principal', /R\$\s?\d/.test(await p.locator('body').innerText()) && (await bt().getAttribute('aria-label'))==='Ocultar saldo');
 // site público nunca é afetado
 await bt().click(); await p.goto(B+'/'); await p.waitForTimeout(1200); ok('S01 site público não é afetado (preços aparecem)', /R\$\s?\d/.test(await p.locator('body').innerText()));
 await p.goto(B+'/painel/dashboard'); await p.waitForSelector('text=Faturamento no período'); await p.evaluate(AXE); const ax=await p.evaluate(async()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}})).violations.map(v=>v.id+'('+v.nodes.length+')')); ok('A11 axe painel (saldo oculto)', ax.length===0, ax.join(','));
 for (const w of [320,390,1280]) { await p.setViewportSize({width:w,height:800}); const sw=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]); ok(`L01 sem rolagem horizontal ${w}px`, sw[0]<=sw[1], sw.join('/')); }
 await p.goto(B+'/rifinha-admin'); await p.waitForSelector('text=Reservados'); await p.setViewportSize({width:320,height:800}); await p.evaluate(AXE); const ax2=await p.evaluate(async()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}})).violations.map(v=>v.id+'('+v.nodes.length+')')); ok('A12 axe rifinha admin', ax2.length===0, ax2.join(','));
 ok('E01 sem erros de console', errs.length===0, errs.slice(0,2).join('|'));
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n').slice(0,3).join(' | ')); process.exit(1)});
