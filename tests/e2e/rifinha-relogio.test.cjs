// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs=require('fs'); const S=E2E_OUT; const AXE=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
const PIX={tipo:'telefone',chave:'+5511948187124',recebedor:'HELLEN NUNES',cidade:'BRASIL',banco:'Mercado Pago',contato_nome:'Eduardo',contato_whatsapp:'5511959138332'};
(async()=>{
 const br=await chromium.launch(); const ctx=await br.newContext({viewport:{width:390,height:700},deviceScaleFactor:2});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 await p.clock.install({time:new Date('2026-11-17T12:00:00')});
 console.log('a');await p.goto(B+'/rifinha',{waitUntil:'domcontentloaded'});console.log('b'); await p.evaluate(x=>{localStorage.clear(); localStorage.setItem('elevva-demo-rifinha-pix',JSON.stringify(x))},PIX); await p.reload(); await p.waitForSelector('text=Escolha seus números');console.log('c');
 await p.click('button[aria-label="Número 23, disponível"]'); await p.fill('input[autocomplete=name]','Patrick Alves'); await p.fill('input[type=tel]','(21) 97470-6670'); await p.getByRole('button',{name:/Reservar/}).click(); await p.waitForSelector('text=Números reservados!');
 const t=()=>p.locator('[role=timer]').innerText();
 await p.clock.runFor(1000); let x=await t(); ok('T01 relógio aparece na tela do Pix perto de 05:00', /0(4:5\d|5:00)/.test(x), x.replace(/\n/g,' '));
 ok('T02 avisa "Você tem 5 minutos para pagar"', /5 minutos para pagar/.test(x));
 await p.clock.runFor(60000); x=await t(); ok('T03 depois de 1 min conta ~03:5x/04:0x', /0(3:5\d|4:0\d)/.test(x), x.split('\n')[0]);
 await p.clock.fastForward(200000); await p.clock.runFor(500); x=await t(); ok('T04 aos ~4:21 mostra ~00:3x e fica em alerta (âmbar)', /00:(3\d|4\d)/.test(x) && (await p.locator('[role=timer] svg circle').nth(1).getAttribute('class')).includes('amber'), x.split('\n')[0]);
 await p.screenshot({path:S+'tm_urg.png'});
 await p.clock.fastForward(60000); await p.clock.runFor(6000); await p.waitForSelector('text=Reserva expirada',{timeout:5000}); const ex=await p.locator('[role=status]').first().innerText(); ok('T05 chega a 00:00 e vira "Reserva expirada"', /Reserva expirada/.test(ex) && /voltaram para a lista/.test(ex), ex.replace(/\n/g,' ').slice(0,80));
 ok('T06 na tela de expirada não há Pix para copiar, mas há "Escolher números de novo"', (await p.locator('text=Copiar código Pix').count())===0 && (await p.getByRole('button',{name:'Escolher números de novo'}).count())===1);
 await p.screenshot({path:S+'tm_fim.png'});
 await p.reload(); await p.waitForSelector('text=Reserva expirada'); ok('T07 recarregar mantém a tela de expirada', true);
 await p.getByRole('button',{name:'Escolher números de novo'}).click(); await p.waitForSelector('text=Escolha seus números'); ok('T08 "Escolher números de novo" volta à grade com o 23 livre', (await p.locator('button[aria-label="Número 23, disponível"]').count())===1);
 await p.click('button[aria-label="Número 07, disponível"]'); await p.fill('input[autocomplete=name]','Patrick Alves'); await p.fill('input[type=tel]','(21) 97470-6670'); await p.getByRole('button',{name:/Reservar/}).click(); await p.waitForSelector('text=Números reservados!'); await p.clock.runFor(500); x=await t(); ok('T09 nova reserva reinicia o relógio em 05:00', /0(4:5\d|5:00)/.test(x), x.split('\n')[0]);
 await p.evaluate(AXE); const ax=await p.evaluate(async()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}})).violations.map(v=>v.id+'('+v.nodes.length+')')); ok('T10 axe sem violações', ax.length===0, ax.join(','));
 await p.screenshot({path:S+'tm_ok.png'});
 ok('T11 sem erros de console', errs.length===0, errs.slice(0,2).join('|'));
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n').slice(0,3).join(' | ')); process.exit(1)});
