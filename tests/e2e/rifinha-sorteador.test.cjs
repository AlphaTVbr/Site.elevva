// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs=require('fs'); const AXE=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
const agora=()=>new Date().toISOString();
const base=()=>[{numero:3,nome:'Ana Souza',telefone:'11912345678',pago:true},{numero:7,nome:'Bia Lima',telefone:'21977776666',pago:true},{numero:12,nome:'Caio Nunes',telefone:'21966665555',pago:true},{numero:21,nome:'Ana Souza',telefone:'11912345678',pago:true},{numero:30,nome:'Dani Reis',telefone:'21955554444',pago:false},{numero:33,nome:'Eli Costa',telefone:'21944443333',pago:false}].map(x=>({...x,created_at:agora()}));
(async()=>{
 const br=await chromium.launch(); const mk=(o={})=>br.newContext({viewport:{width:390,height:900},permissions:['clipboard-read','clipboard-write'],...o});
 const ctx=await mk(); const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 const seed=async(pg,lista,extra={})=>{ await pg.goto(B+'/rifinha'); await pg.evaluate(([l,e])=>{localStorage.clear(); localStorage.setItem('elevva-demo-rifinha',JSON.stringify(l)); for(const k in e) localStorage.setItem(k,e[k])},[lista,extra]); };
 const entrar=async(pg)=>{ await pg.goto(B+'/login'); await pg.waitForSelector('text=Modo demonstração'); await pg.click('button:has-text("Ana")'); await pg.waitForTimeout(700); await pg.goto(B+'/rifinha-admin'); await pg.waitForSelector('text=Copiar modelo'); };
 const ganhadores=async(pg)=>pg.locator('section:has(h2:text("Sortear os prêmios")) ol > li');
 const nums=async(pg)=>(await pg.locator('section:has(h2:text("Sortear os prêmios")) ol > li span.grid').allInnerTexts()).map(x=>parseInt(x,10));
 const sortearTodos=async(pg,espera=3600)=>{ await pg.getByRole('button',{name:/Sortear (os \d+ prêmios|o prêmio|tudo de novo)/}).click(); await pg.waitForTimeout(espera); };
 // ---- sem nenhum pago
 await seed(p,base().map(x=>({...x,pago:false}))); await entrar(p);
 ok('S01 sem número pago: avisa e o botão fica desabilitado', (await p.locator('text=Marque pelo menos um número como pago').count())===1 && await p.getByRole('button',{name:/Sortear os 3 prêmios/}).isDisabled());
 // ---- com pagos
 await seed(p,base()); await entrar(p);
 ok('S02 concorrem 4 números pagos', (await p.locator('text=Concorrem 4 números pagos').count())===1);
 ok('S03 aviso de que cada número vale uma chance', (await p.locator('text=Cada número vale uma chance').count())===1);
 await p.getByRole('button',{name:/Sortear os 3 prêmios/}).dblclick(); await p.waitForTimeout(1000);
 ok('S04 durante o suspense o botão fica bloqueado', await p.getByRole('button',{name:/Sortear os 3 prêmios/}).isDisabled());
 await p.waitForSelector('text=Copiar resultado para o grupo',{timeout:6000}); const n1=await nums(p);
 ok('S05 duplo clique gera 1 sorteio: 3 prêmios, 3 números DIFERENTES', n1.length===3 && new Set(n1).size===3, n1.join(','));
 ok('S06 só números PAGOS ganham (03, 07, 12, 21)', n1.every(n=>[3,7,12,21].includes(n)), n1.join(','));
 const li=(await ganhadores(p)).first(); const zap=decodeURIComponent(await li.locator('a[aria-label^="Avisar"]').getAttribute('href'));
 ok('S07 ganhador tem nome, telefone mascarado e WhatsApp com o prêmio certo', /wa\.me\/55(11|21)\d{9}/.test(zap) && zap.includes('1º prêmio:') && zap.includes('a gente seleciona no site') && zap.includes(`número *${String(n1[0]).padStart(2,'0')}*`) && zap.includes('Frete por conta do ganhador') && /\(\d\d\) 9\d{4}-\d{4}/.test(await li.innerText()), zap.slice(0,110));
 await p.screenshot({path:E2E_OUT+'sr_res.png'});
 // ---- sortear só um prêmio
 await p.locator('button[aria-label="Sortear de novo o 2º prêmio"]').click(); await p.waitForTimeout(3600); const n2=await nums(p);
 ok('S08 sortear só o 2º: 1º e 3º ficam iguais', n2[0]===n1[0] && n2[2]===n1[2] && n2.length===3, n1+' -> '+n2);
 ok('S09 o novo 2º é o único número que ainda não tinha saído (4º pago)', ![n1[0],n1[1],n1[2]].includes(n2[1]) && [3,7,12,21].includes(n2[1]), String(n2[1]));
 await p.locator('button[aria-label="Sortear de novo o 3º prêmio"]').click(); await p.waitForTimeout(800); 
 ok('S10 sem números novos: avisa e não troca ninguém', (await p.locator('text=Não há mais números para sortear').count())===1 && (await nums(p)).join()===n2.join());
 // ---- copiar
 await p.click('text=Copiar resultado para o grupo'); await p.waitForSelector('text=Copiado!'); const t=await p.evaluate(()=>navigator.clipboard.readText());
 ok('S11 texto do grupo: título, prêmios e "Número NN - Nome"', t.startsWith('ELEVVA PHARMA SHOP\n\n🏆 RESULTADO DA RIFINHA 🏆') && t.includes('🥇 1º PRÊMIO: a gente seleciona no site') && /🎟️ Número \d\d - \w/.test(t) && t.trim().endsWith('💜'), t.split('\n').slice(0,6).join(' | '));
 ok('S12 texto do grupo NÃO leva telefone', !/9\d{4}-?\d{4}|\(\d\d\)/.test(t));
 // ---- persistência
 await p.reload(); await p.waitForSelector('text=Copiar resultado para o grupo',{timeout:6000}); ok('S13 recarregar mantém o resultado', (await nums(p)).join()===n2.join());
 await p.click('text=Limpar resultado'); await p.waitForTimeout(300); ok('S14 limpar resultado remove da tela', (await p.locator('text=Copiar resultado para o grupo').count())===0); await p.reload(); await p.waitForSelector('text=Copiar modelo'); ok('S15 e não volta ao recarregar', (await p.locator('text=Copiar resultado para o grupo').count())===0);
 await p.evaluate(()=>localStorage.setItem('elevva-rifinha-sorteio',JSON.stringify({resultado:[{numero:3,nome:'X',telefone:'11912345678',pago:true,created_at:''}],sorteados:[3],quando:Date.now()-25*3600*1000}))); await p.reload(); await p.waitForSelector('text=Copiar modelo'); ok('S16 resultado com mais de 24 h é descartado', (await p.locator('text=Copiar resultado para o grupo').count())===0);
 await p.evaluate(()=>localStorage.setItem('elevva-rifinha-sorteio','{lixo')); await p.reload(); await p.waitForSelector('text=Copiar modelo'); ok('S17 dado guardado corrompido não quebra o painel', (await p.locator('text=Sortear os prêmios').count())===1);
 // ---- incluir não pagos
 await p.evaluate(()=>localStorage.removeItem('elevva-rifinha-sorteio')); await p.reload(); await p.waitForSelector('text=Copiar modelo'); await p.locator('label:has-text("Incluir também")').click();
 ok('S18 incluir não pagos: concorrem 6 (pagos e reservados)', (await p.locator('text=Concorrem 6 números (pagos e reservados)').count())===1);
 // ---- poucos números para muitos prêmios
 await seed(p,base().slice(0,2),{'elevva-demo-rifinha-premios':JSON.stringify(['p um','p dois','p tres','p quatro','p cinco'])}); await entrar(p);
 ok('S19 2 números e 5 prêmios: aviso', (await p.locator('text=Há só 2 números para 5 prêmios').count())===1);
 await sortearTodos(p); const li5=await ganhadores(p); ok('S20 lista os 5 prêmios, 2 com ganhador e 3 "Sem ganhador"', (await li5.count())===5 && (await p.locator('text=Sem ganhador (não havia números suficientes)').count())===3);
 await p.click('text=Copiar resultado para o grupo'); const t5=await p.evaluate(()=>navigator.clipboard.readText()); ok('S21 texto do grupo traz "Sem ganhador" e a medalha 🏅 do 4º', t5.includes('Sem ganhador') && t5.includes('🏅 4º PRÊMIO: p quatro'));
 await seed(p,base().slice(0,1)); await entrar(p); await sortearTodos(p); ok('S22 1 número e 3 prêmios: 1 ganhador', (await nums(p)).length===1);
 // ---- não pagos que ganham aparecem avisados
 await seed(p,base().slice(4).map(x=>({...x}))); await entrar(p); await p.locator('label:has-text("Incluir também")').click(); await sortearTodos(p); ok('S23 ganhador sem pagamento aparece com aviso "(ainda sem pagar)"', (await p.locator('text=(ainda sem pagar)').count())>=1);
 // ---- layout / acessibilidade
 await seed(p,base()); await entrar(p); await sortearTodos(p);
 for (const w of [320,390,1280]) { await p.setViewportSize({width:w,height:900}); const sw=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]); ok(`S24 sem rolagem horizontal ${w}px`, sw[0]<=sw[1], sw.join('/')); }
 await p.setViewportSize({width:390,height:900}); await p.evaluate(AXE); const ax=await p.evaluate(async()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}})).violations.map(v=>v.id+'('+v.nodes.length+')')); ok('S25 acessibilidade (axe) com resultado na tela', ax.length===0, ax.join(','));
 ok('S26 sem erros de console', errs.length===0, errs.slice(0,2).join('|'));
 // ---- movimento reduzido: resultado imediato
 const c2=await mk({reducedMotion:'reduce'}); const q=await c2.newPage(); await seed(q,base()); await entrar(q); await q.getByRole('button',{name:/Sortear os 3 prêmios/}).click(); await q.waitForTimeout(500);
 ok('S27 movimento reduzido: resultado aparece na hora (sem 3 s de suspense)', (await q.locator('text=Copiar resultado para o grupo').count())===1);
 // ---- justiça: 400 sorteios pela tela, 1 prêmio entre 4 números pagos
 await seed(q,base(),{'elevva-demo-rifinha-premios':JSON.stringify(['único prêmio'])}); await entrar(q); const cont={3:0,7:0,12:0,21:0}; const N=400;
 for(let i=0;i<N;i++){ await q.getByRole('button',{name:/Sortear o prêmio|Sortear tudo de novo/}).click(); const n=(await nums(q))[0]; cont[n]++; }
 const esp=N/4, chi=Object.values(cont).reduce((s,x)=>s+(x-esp)**2/esp,0);
 ok('S28 justiça: 400 sorteios entre 4 números, qui-quadrado '+chi.toFixed(2)+' (limite 7,81)', chi<7.81, JSON.stringify(cont));
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n').slice(0,3).join(' | ')); process.exit(1)});
