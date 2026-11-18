// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright');
const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
(async()=>{
 const br=await chromium.launch(); const ctx=await br.newContext({viewport:{width:390,height:860},deviceScaleFactor:2,permissions:['clipboard-read','clipboard-write']});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 const S=E2E_OUT;
 // pré-ocupa 07 e 12 como "outra pessoa"
 await p.goto(B+'/rifinha'); await p.waitForSelector('text=Escolha seus números');
 await p.evaluate(()=>localStorage.setItem('elevva-demo-rifinha',JSON.stringify([{numero:7,nome:'Bia',telefone:'21977776666',pago:false,created_at:new Date().toISOString()},{numero:12,nome:'Caio',telefone:'21966665555',pago:true,created_at:new Date().toISOString()}])));
 await p.reload(); await p.waitForSelector('button[aria-label^="Número 07"]');
 ok('R01 40 botões de número', (await p.locator('button[aria-label^="Número"]').count())===40);
 ok('R02 07 e 12 aparecem ocupados e desabilitados', await p.locator('button[aria-label="Número 07, ocupado"]').isDisabled() && await p.locator('button[aria-label="Número 12, ocupado"]').isDisabled());
 ok('R03 contador: 38 livres de 40', (await p.locator('text=38 livres de 40').count())===1);
 ok('R04 título, preço e frete', (await p.locator('body').innerText()).includes('R$') && (await p.locator('text=Frete por conta do ganhador').count())===1);
 ok('R05 sem links/itens da loja', (await p.locator('a').count())===0 && !/carrinho|catálogo/i.test(await p.locator('body').innerText()));
 await p.screenshot({path:S+'r_topo.png'});
 // escolhe 03 e 21
 await p.click('button[aria-label="Número 03, disponível"]'); await p.click('button[aria-label="Número 21, disponível"]');
 ok('R06 resumo mostra 03, 21 e R$ 40,00', (await p.locator('form').innerText()).includes('03, 21') && /R\$\s?40,00/.test(await p.locator('form').innerText()));
 await p.click('button[aria-label="Número 03, escolhido"]'); ok('R07 clicar de novo desmarca', (await p.locator('form').innerText()).includes('21') && !(await p.locator('form').innerText()).includes('03,'));
 await p.click('button[aria-label="Número 03, disponível"]');
 // limite de 10
 for (const n of [1,2,4,5,6,8,9,10]) await p.click(`button[aria-label="Número ${String(n).padStart(2,'0')}, disponível"]`);
 ok('R08 já tem 10 escolhidos', (await p.locator('form').innerText()).includes('10 números'));
 await p.click('button[aria-label="Número 11, disponível"]'); ok('R09 11º número bloqueado com aviso', (await p.locator('[role=alert]').innerText()).includes('até 10'));
 for (const n of [1,2,4,5,6,8,9,10]) await p.click(`button[aria-label="Número ${String(n).padStart(2,'0')}, escolhido"]`);
 // validações
 await p.getByRole('button',{name:/Reservar/}).click(); ok('R10 sem nome -> erro', await p.locator('[role=alert]').innerText().then(t=>/nome/i.test(t)));
 await p.fill('input[autocomplete=name]','Ana Souza'); await p.getByRole('button',{name:/Reservar/}).click(); ok('R11 sem telefone -> erro', await p.locator('[role=alert]').innerText().then(t=>/telefone/i.test(t)));
 // CORRIDA: outra pessoa leva o 21 enquanto a Ana está preenchendo
 await p.evaluate(()=>{const l=JSON.parse(localStorage.getItem('elevva-demo-rifinha')); l.push({numero:21,nome:'Dani',telefone:'21955554444',pago:false,created_at:new Date().toISOString()}); localStorage.setItem('elevva-demo-rifinha',JSON.stringify(l))});
 await p.fill('input[type=tel]','21912345678'); await p.getByRole('button',{name:/Reservar/}).click();
 await p.waitForSelector('[role=alert]'); const msg=await p.locator('[role=alert]').innerText();
 ok('R12 corrida: avisa que 21 foi levado por outra pessoa', /21/.test(msg) && /outra/.test(msg), msg);
 const demo=await p.evaluate(()=>JSON.parse(localStorage.getItem('elevva-demo-rifinha')).map(x=>x.numero).sort((a,b)=>a-b));
 ok('R13 TUDO OU NADA: o 03 NÃO foi gravado junto', !demo.includes(3), demo.join(','));
 ok('R14 21 saiu da seleção e aparece ocupado', await p.locator('button[aria-label="Número 21, ocupado"]').isDisabled());
 ok('R15 03 continua escolhido', (await p.locator('button[aria-label="Número 03, escolhido"]').count())===1);
 await p.screenshot({path:S+'r_erro.png'});
 // agora reserva 03 + 22 com duplo clique
 await p.click('button[aria-label="Número 22, disponível"]'); await p.getByRole('button',{name:/Reservar 2 números/}).dblclick();
 await p.waitForSelector('text=Números reservados!');
 const d2=await p.evaluate(()=>JSON.parse(localStorage.getItem('elevva-demo-rifinha')).filter(x=>x.nome==='Ana Souza').map(x=>x.numero).sort((a,b)=>a-b));
 ok('R16 duplo clique grava uma vez só (03 e 22)', d2.join(',')==='3,22', d2.join(','));
 ok('R17 tela de sucesso com números e total R$ 40,00', /03/.test(await p.locator('[role=status]').innerText()) && /R\$\s?40,00/.test(await p.locator('[role=status]').innerText()));
 await p.screenshot({path:S+'r_ok.png'});
 await p.getByRole('button',{name:'Voltar'}).click(); await p.waitForSelector('text=Escolha seus números');
 ok('R18 03 e 22 agora aparecem ocupados', await p.locator('button[aria-label="Número 03, ocupado"]').isDisabled() && await p.locator('button[aria-label="Número 22, ocupado"]').isDisabled());
 // mesma Ana tenta mais 9 (limite 10 por telefone: já tem 2 -> 9 = 11)
 for (const n of [1,2,4,5,6,8,9,10,11]) await p.click(`button[aria-label="Número ${String(n).padStart(2,'0')}, disponível"]`);
 await p.fill('input[autocomplete=name]','Ana Souza'); await p.fill('input[type=tel]','+55 21 91234-5678'); await p.getByRole('button',{name:/Reservar 9 números/}).click();
 await p.waitForSelector('[role=alert]'); ok('R19 limite por telefone (mesmo com +55) -> aviso com restantes', /até 10/.test(await p.locator('[role=alert]').innerText()) && /8/.test(await p.locator('[role=alert]').innerText()), await p.locator('[role=alert]').innerText());
 // layout (a reserva guardada levaria de volta ao pagamento; aqui queremos a grade)
 await p.evaluate(()=>localStorage.removeItem('elevva-rifinha-pagamento'));
 for (const w of [320,390,768,1440]) { await p.setViewportSize({width:w,height:900}); await p.goto(B+'/rifinha'); await p.waitForSelector('text=Escolha seus números'); const sw=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]); ok(`R20 sem rolagem horizontal ${w}px`, sw[0]<=sw[1], sw.join('/')); }
 ok('R21 título da aba', (await p.title()).startsWith('Rifinha'));
 ok('R22 noindex', (await p.locator('meta[name=robots]').getAttribute('content'))==='noindex, nofollow');
 ok('R23 sem erros de console', errs.length===0, errs.slice(0,2).join('|'));
 await p.setViewportSize({width:1280,height:900}); await p.goto(B+'/rifinha'); await p.waitForSelector('text=Escolha seus números'); await p.screenshot({path:S+'r_desk.png'});
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n')[0]); process.exit(1)});
