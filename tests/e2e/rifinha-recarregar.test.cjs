// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright');
const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
const PIX={tipo:'telefone',chave:'+5511948187124',recebedor:'HELLEN NUNES',cidade:'BRASIL',banco:'Mercado Pago',contato_nome:'Eduardo',contato_whatsapp:'5511959138332'};
(async()=>{
 const br=await chromium.launch(); const ctx=await br.newContext({viewport:{width:390,height:900},deviceScaleFactor:2,permissions:['clipboard-read','clipboard-write']});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())}); const S=E2E_OUT;
 const reservar=async(nums,nome,tel)=>{ for(const n of nums) await p.click(`button[aria-label="Número ${String(n).padStart(2,'0')}, disponível"]`); await p.fill('input[autocomplete=name]',nome); await p.fill('input[type=tel]',tel); await p.getByRole('button',{name:/Reservar/}).click(); await p.waitForSelector('text=Números reservados!'); };
 await p.goto(B+'/rifinha'); await p.evaluate(x=>{localStorage.clear(); localStorage.setItem('elevva-demo-rifinha-pix',JSON.stringify(x))},PIX); await p.reload(); await p.waitForSelector('text=Escolha seus números');
 await reservar([3,21],'Ana Souza','(11) 91234-5678');
 await p.getByRole('button',{name:'Já paguei'}).click(); await p.waitForSelector('text=Boa sorte na Rifinha'); const a=await p.locator('a:has-text("Enviar comprovante")'); const href=await a.getAttribute('href'); const msg=decodeURIComponent(href);
 ok('C01 comprovante vai para o WhatsApp do Eduardo (não da loja)', href.startsWith('https://wa.me/5511959138332?text='), href.slice(0,45));
 ok('C02 mensagem começa com "Olá, Eduardo!" e traz números, valor e nome', msg.includes('Olá, Eduardo!') && msg.includes('03, 21') && /R\$\s?40,00/.test(msg) && msg.includes('Ana Souza'), msg.slice(0,110));
 ok('C03 tela avisa para quem vai o comprovante', (await p.locator('text=O comprovante vai para Eduardo, (11) 95913-8332').count())===1);
 // ---- persistência (volta ao Pix e recarrega)
 await p.getByRole('button',{name:'Ver o Pix de novo'}).click(); await p.waitForSelector('text=Copiar código Pix'); await p.reload(); await p.waitForSelector('text=Números reservados!',{timeout:6000});
 ok('R01 recarregar a página mantém a tela de pagamento', (await p.locator('[role=status]').innerText()).includes('03') && (await p.locator('text=Copiar código Pix').count())===1);
 ok('R02 grade de números não aparece junto', (await p.locator('text=Escolha seus números').count())===0);
 await p.click('text=Copiar código Pix'); await p.waitForSelector('text=Código copiado!'); ok('R03 copiar código Pix funciona depois de restaurar', (await p.evaluate(()=>navigator.clipboard.readText())).startsWith('000201'));
 await p.getByRole('button',{name:'Voltar'}).click(); await p.waitForSelector('text=Escolha seus números'); await p.getByRole('button',{name:'Dispensar este aviso'}).click(); await p.reload(); await p.waitForSelector('text=Escolha seus números');
 ok('R04 "Voltar" + "Dispensar" limpa o que estava guardado', (await p.locator('text=Números reservados!').count())===0);
 // vencido (mais de 12 h) não volta
 await p.evaluate(()=>localStorage.setItem('elevva-rifinha-pagamento',JSON.stringify({numeros:[5],nome:'X',zap:null,pix:null,quando:Date.now()-13*3600*1000}))); await p.reload(); await p.waitForSelector('text=Escolha seus números');
 ok('R05 tela guardada há mais de 12 h é descartada', (await p.locator('text=Números reservados!').count())===0);
 // equipe liberou os números: a tela guardada some
 await p.evaluate(()=>{localStorage.setItem('elevva-rifinha-pagamento',JSON.stringify({numeros:[7,8],nome:'Bia',zap:null,pix:null,quando:Date.now()})); localStorage.setItem('elevva-demo-rifinha',JSON.stringify([{numero:7,nome:'Bia',telefone:'21977776666',pago:false,created_at:new Date().toISOString()}]))}); await p.reload(); await p.waitForSelector('text=Números reservados!'); await p.waitForTimeout(600);
 ok('R06 números que a equipe liberou saem da tela guardada (sobra só o 07)', (await p.locator('[role=status]').innerText()).includes('07') && !(await p.locator('[role=status]').innerText()).includes('08'));
 await p.evaluate(()=>localStorage.setItem('elevva-demo-rifinha','[]')); await p.reload(); await p.waitForSelector('text=Escolha seus números'); await p.waitForTimeout(600);
 ok('R07 se todos foram liberados, volta para a grade', (await p.locator('text=Números reservados!').count())===0);
 ok('R08 tela guardada com dado corrompido não quebra a página', await (async()=>{ await p.evaluate(()=>localStorage.setItem('elevva-rifinha-pagamento','{lixo')); await p.reload(); await p.waitForSelector('text=Escolha seus números',{timeout:5000}); return true })());
 // ---- admin
 await p.goto(B+'/login'); await p.waitForSelector('text=Modo demonstração'); await p.click('button:has-text("Ana")'); await p.waitForTimeout(800);
 await p.goto(B+'/rifinha-admin'); await p.waitForSelector('text=Copiar modelo');
 ok('D01 cartão do Pix mostra o contato do comprovante', (await p.locator('section:has-text("Pix configurado")').innerText()).includes('Comprovante para Eduardo, (11) 95913-8332'));
 await p.click('button:has-text("Editar")'); await p.waitForSelector('text=Chave Pix da rifinha');
 ok('D02 editor traz nome e WhatsApp preenchidos', (await p.locator('input[placeholder="Eduardo"]').inputValue())==='Eduardo' && (await p.locator('input[placeholder="(11) 90000-0000"]').last().inputValue())==='(11) 95913-8332');
 await p.locator('input[placeholder="(11) 90000-0000"]').last().fill('123'); await p.click('button:has-text("Salvar Pix")'); ok('D03 WhatsApp inválido é bloqueado', (await p.locator('[role=alert]').innerText()).includes('inválido'));
 await p.locator('input[placeholder="(11) 90000-0000"]').last().fill('11 95913 8332'); await p.click('button:has-text("Salvar Pix")'); await p.waitForSelector('text=Pix configurado'); await p.waitForTimeout(400);
 const c=await p.evaluate(()=>JSON.parse(localStorage.getItem('elevva-demo-rifinha-pix'))); ok('D04 salva no formato 5511959138332', c.contato_whatsapp==='5511959138332' && c.contato_nome==='Eduardo', JSON.stringify(c));
 await p.evaluate(()=>{localStorage.setItem('elevva-demo-rifinha',JSON.stringify([{numero:9,nome:'Bia Lima',telefone:'21977776666',pago:false,created_at:new Date().toISOString()}]))}); await p.reload(); await p.waitForSelector('text=Copiar modelo');
 const cob=decodeURIComponent(await p.locator('a[aria-label="Cobrar Bia Lima no WhatsApp"]').getAttribute('href'));
 ok('D05 cobrança manda enviar o comprovante para o Eduardo, com o link do WhatsApp dele', cob.includes('envie o comprovante para Eduardo: https://wa.me/5511959138332') && !cob.includes('por aqui'), cob.split('\n').slice(-1)[0].slice(0,90));
 await p.click('button:has-text("Editar")'); await p.locator('input[placeholder="Eduardo"]').fill(''); await p.locator('input[placeholder="(11) 90000-0000"]').last().fill(''); await p.click('button:has-text("Salvar Pix")'); await p.waitForSelector('text=Pix configurado'); await p.waitForTimeout(400);
 ok('D06 apagar o contato volta para o WhatsApp da loja', (await p.locator('section:has-text("Pix configurado")').innerText()).includes('WhatsApp da loja'));
 const cob2=decodeURIComponent(await p.locator('a[aria-label="Cobrar Bia Lima no WhatsApp"]').getAttribute('href')); ok('D07 sem contato, a cobrança volta ao "por aqui"', cob2.includes('por aqui'));
 for (const w of [320,390]) { await p.setViewportSize({width:w,height:900}); const sw=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]); ok(`L01 sem rolagem horizontal ${w}px`, sw[0]<=sw[1], sw.join('/')); }
 ok('Z01 sem erros de página', errs.filter(e=>!/Failed to load resource|net::ERR/.test(e)).length===0, errs.slice(0,2).join('|'));
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n').slice(0,3).join(' | ')); process.exit(1)});
