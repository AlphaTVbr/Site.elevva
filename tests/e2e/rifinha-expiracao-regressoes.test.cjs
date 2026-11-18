// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const S=E2E_OUT;
const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
const PIX={tipo:'telefone',chave:'+5511948187124',recebedor:'HELLEN NUNES',cidade:'BRASIL',banco:'Mercado Pago',contato_nome:'Eduardo',contato_whatsapp:'5511959138332'};
(async()=>{
 const br=await chromium.launch(); const ctx=await br.newContext({viewport:{width:390,height:900}}); const c=await ctx.newPage(); const errs=[]; c.on('pageerror',e=>errs.push(e.message)); c.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 await ctx.clock.install({time:new Date('2026-11-17T12:00:00')});
 await c.goto(B+'/rifinha'); await c.evaluate(x=>{localStorage.clear(); localStorage.setItem('elevva-demo-rifinha-pix',JSON.stringify(x))},PIX); await c.reload(); await c.waitForSelector('text=Escolha seus números');
 const reservar=async(nums,nome,tel)=>{ for(const n of nums) await c.click(`button[aria-label="Número ${String(n).padStart(2,'0')}, disponível"]`); await c.fill('input[autocomplete=name]',nome); await c.fill('input[type=tel]',tel); await c.getByRole('button',{name:/Reservar/}).click(); await c.waitForSelector('text=Números reservados!'); await c.waitForTimeout(650); };
 const tela=()=>c.locator('[role=status]').first().innerText();
 // 1) reserva vencida com a pessoa na grade: a reserva nova NÃO soma os números vencidos
 await reservar([5,6],'Ana Paula','(21) 97474-6670'); await c.getByRole('button',{name:'Voltar'}).click(); await c.waitForSelector('text=Escolha seus números');
 await ctx.clock.fastForward(5*60*1000+2000); await ctx.clock.runFor(12000);
 const ban=await c.locator('[aria-label="Reserva aguardando pagamento"]').innerText(); ok('R01 banner avisa "Reserva expirada" quando vence com a pessoa na grade', /Reserva expirada/.test(ban), ban.replace(/\n/g,' ').slice(0,60));
 await reservar([7],'Ana Paula','(21) 97474-6670'); const t1=await tela();
 const fichas=(await c.locator('[role=status] span.w-12').allInnerTexts()).join(','); ok('R02 reservar o 07 depois de vencer: pagamento só do 07 (R$ 20), sem somar o 05 e o 06', fichas==='07' && /R\$\s?20,00/.test(t1), 'fichas='+fichas);
 ok('R03 o 05 e o 06 estão livres de novo na grade', await (async()=>{ await c.getByRole('button',{name:'Voltar'}).click(); await c.waitForSelector('text=Escolha seus números'); return (await c.locator('button[aria-label="Número 05, disponível"]').count())===1 && (await c.locator('button[aria-label="Número 06, disponível"]').count())===1 })());
 // 2) dispensar o aviso não esquece a reserva: a próxima soma
 await c.evaluate(()=>localStorage.removeItem('elevva-rifinha-pagamento')); await c.goto(B+'/rifinha'); await c.waitForSelector('text=Escolha seus números');
 await reservar([13,14],'Bia Lima','(11) 98888-7777'); await c.getByRole('button',{name:'Voltar'}).click(); await c.waitForSelector('text=Escolha seus números');
 await c.getByRole('button',{name:'Dispensar este aviso'}).click(); await c.waitForTimeout(300);
 ok('R04 "Dispensar" some com o aviso do topo', (await c.locator('[aria-label="Reserva aguardando pagamento"]').count())===0);
 await reservar([19],'Bia Lima','(11) 98888-7777'); const t2=await tela();
 const f2=(await c.locator('[role=status] span.w-12').allInnerTexts()).join(','); ok('R05 depois de dispensar, reservar mais soma tudo: 13, 14 e 19 = R$ 60', f2==='13,14,19' && /R\$\s?60,00/.test(t2), 'fichas='+f2);
 // 3) dispensado + vence: não aparece tela de "expirada" do nada
 await c.getByRole('button',{name:'Voltar'}).click(); await c.waitForSelector('text=Escolha seus números'); await c.getByRole('button',{name:'Dispensar este aviso'}).click();
 await ctx.clock.fastForward(5*60*1000+2000); await ctx.clock.runFor(12000); await c.waitForTimeout(300);
 ok('R06 aviso dispensado e reserva vencida: nada de tela de expirada surgindo', (await c.locator('text=Reserva expirada').count())===0 && (await c.locator('button[aria-label="Número 13, disponível"]').count())===1);
 ok('R07 sem erros de console', errs.length===0, errs.slice(0,2).join('|'));
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n').slice(0,10).join(' | ')); process.exit(1)});
