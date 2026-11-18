// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs=require('fs'); const S=E2E_OUT; const AXE=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
const PIX={tipo:'telefone',chave:'+5511948187124',recebedor:'HELLEN NUNES',cidade:'BRASIL',banco:'Mercado Pago',contato_nome:'Eduardo',contato_whatsapp:'5511959138332'};
(async()=>{
 const br=await chromium.launch(); const ctx=await br.newContext({viewport:{width:390,height:900},deviceScaleFactor:2}); const errs=[];
 const c=await ctx.newPage(), a=await ctx.newPage(); for(const p of [c,a]){p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())})}
 await ctx.clock.install({time:new Date('2026-11-17T12:00:00')});
 await a.goto(B+'/login'); await a.evaluate(x=>{localStorage.clear(); localStorage.setItem('elevva-demo-rifinha-pix',JSON.stringify(x))},PIX); await a.reload(); await a.waitForSelector('text=Modo demonstração'); await a.click('button:has-text("Ana")'); await a.waitForTimeout(800);
 await c.goto(B+'/rifinha'); await c.waitForSelector('text=Escolha seus números');
 const reservar=async(nums,nome,tel)=>{ await c.bringToFront(); for(const n of nums) await c.click(`button[aria-label="Número ${String(n).padStart(2,'0')}, disponível"]`); await c.fill('input[autocomplete=name]',nome); await c.fill('input[type=tel]',tel); await c.getByRole('button',{name:/Reservar/}).click(); await c.waitForSelector('text=Números reservados!'); };
 await reservar([23,7],'Patrick Alves','(21) 97474-6670'); await ctx.clock.runFor(1500);
 const t=()=>c.locator('[role=timer]').innerText();
 ok('E01 relógio perto de 05:00 com 2 números', /0(4:5\d|5:00)/.test(await t()), (await t()).split('\n')[0]);
 await a.bringToFront(); await a.goto(B+'/rifinha-admin'); await a.waitForSelector('text=Reservados'); await ctx.clock.runFor(1500);
 const l23=await a.locator('li:has(span:text-is("23"))').first().innerText(); ok('E02 painel mostra a contagem "expira em 0x:xx" na reserva', /expira em 0[45]:\d\d/.test(l23), l23.replace(/\n/g,' ').slice(0,80));
 await a.bringToFront();
 await a.getByRole('button',{name:'Marcar número 07 como pago'}).click(); await a.waitForTimeout(400); await ctx.clock.runFor(12000);
 ok('E03 depois de pagar o 07 o cliente ainda vê o relógio (o 23 segue valendo)', await c.locator('[role=timer]').count()===1);
 // 5 minutos passam
 await ctx.clock.fastForward(5*60*1000); await ctx.clock.runFor(12000);
 const tela=await c.locator('[role=status]').first().innerText(); ok('E04 cliente: número 23 saiu, 07 (pago) ficou e aparece "Pagamento confirmado"', /Pagamento confirmado/.test(tela) && tela.includes('07') && !tela.includes('23'), tela.replace(/\n/g,' ').slice(0,100));
 await a.bringToFront(); await ctx.clock.runFor(16000); await a.waitForTimeout(500);
 ok('E05 painel: 23 aparece em "Reservas expiradas" e na lista voltou a "Livre"', (await a.locator('section[aria-label="Reservas expiradas"]').innerText()).includes('23') && /Livre/.test(await a.locator('li:has(span:text-is("23"))').first().innerText()));
 await a.screenshot({path:S+'te_adm_exp.png',fullPage:true});
 await a.getByRole('button',{name:'Reativar o número 23 como pago'}).click(); await a.waitForTimeout(800);
 ok('E06 reativar: 23 volta como pago e sai da lista de expiradas', (await a.locator('section[aria-label="Reservas expiradas"]').count())===0 && /Pago/.test(await a.locator('li:has(span:text-is("23"))').first().innerText()));
 ok('E07 painel: resumo mostra 2 pagos', /^2\s*\n?Pagos/m.test(await a.locator('section[aria-live=polite]').innerText()) || (await a.locator('section[aria-live=polite]').innerText()).replace(/\n/g,' ').includes('2 Pagos'));
 // cenário 2: reserva que vence sem pagar
 await c.bringToFront(); await c.evaluate(()=>localStorage.removeItem('elevva-rifinha-pagamento')); await c.goto(B+'/rifinha'); await c.waitForSelector('text=Escolha seus números');
 await reservar([15],'Bia Lima','(11) 98888-7777'); await ctx.clock.runFor(1000);
 await ctx.clock.fastForward(5*60*1000+2000); await ctx.clock.runFor(6000);
 await c.waitForSelector('text=Reserva expirada',{timeout:5000}); const ex=await c.locator('[role=status]').first().innerText();
 ok('E08 reserva sem pagamento: cliente vê "Reserva expirada" explicando', /Reserva expirada/.test(ex) && /voltaram para a lista/.test(ex), ex.replace(/\n/g,' ').slice(0,110));
 ok('E09 tem WhatsApp e "Escolher números de novo"', (await c.getByRole('link',{name:/WhatsApp/}).count())===1 && (await c.getByRole('button',{name:'Escolher números de novo'}).count())===1);
 await c.waitForTimeout(1500); await c.screenshot({path:S+'te_exp.png'});
 await c.evaluate(AXE); const ax=await c.evaluate(async()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}})).violations.map(v=>v.id+'('+v.nodes.length+')')); ok('E10 axe na tela de expirada', ax.length===0, ax.join(','));
 await c.reload(); await c.waitForSelector('text=Reserva expirada'); ok('E11 recarregar mantém a explicação (não some sem avisar)', true);
 await c.getByRole('button',{name:'Escolher números de novo'}).click(); await c.waitForSelector('text=Escolha seus números');
 ok('E12 depois de escolher de novo, o 15 está livre na grade e a tela de expirada some', (await c.locator('button[aria-label="Número 15, disponível"]').count())===1 && (await c.locator('text=Reserva expirada').count())===0);
 // tentar reservar de novo funciona
 await reservar([15],'Bia Lima','(11) 98888-7777'); ok('E13 reservar o mesmo número de novo funciona', true);
 ok('E14 sem erros de console', errs.length===0, errs.slice(0,2).join('|'));
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n').slice(0,14).join(' | ')); process.exit(1)});
