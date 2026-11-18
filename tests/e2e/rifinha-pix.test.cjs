// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright');
const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
const crc=(t)=>{let c=0xffff;for(const ch of t){c^=ch.charCodeAt(0)<<8;for(let b=0;b<8;b++)c=c&0x8000?((c<<1)^0x1021)&0xffff:(c<<1)&0xffff}return c.toString(16).toUpperCase().padStart(4,'0')};
const PIX={tipo:'telefone',chave:'+5511948187124',recebedor:'HELLEN NUNES',cidade:'BRASIL',banco:'Mercado Pago'};
(async()=>{
 const br=await chromium.launch(); const ctx=await br.newContext({viewport:{width:390,height:900},deviceScaleFactor:2,permissions:['clipboard-read','clipboard-write']});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 const S=E2E_OUT;
 const reservar=async(nums,nome,tel,btn)=>{ for(const n of nums) await p.click(`button[aria-label="Número ${String(n).padStart(2,'0')}, disponível"]`); await p.fill('input[autocomplete=name]',nome); await p.fill('input[type=tel]',tel); await p.getByRole('button',{name:btn}).click(); await p.waitForSelector('text=Números reservados!'); };
 // ---- sem Pix configurado (fallback)
 await p.goto(B+'/rifinha'); await p.evaluate(()=>{localStorage.clear()}); await p.reload(); await p.waitForSelector('text=Escolha seus números');
 await reservar([5],'Fabi','21911112222',/Reservar número/);
 ok('X01 sem Pix: mostra orientação de WhatsApp e NÃO mostra botão de código', (await p.locator('text=Copiar código Pix').count())===0 && (await p.locator('text=Falar no WhatsApp').count())===1);
 // ---- com Pix
 await p.evaluate(x=>localStorage.setItem('elevva-demo-rifinha-pix',JSON.stringify(x)),PIX); await p.evaluate(()=>localStorage.removeItem('elevva-demo-rifinha')); await p.reload(); await p.waitForSelector('text=Escolha seus números');
 await reservar([3,21],'Ana Souza','(11) 91234-5678',/Reservar 2 números/);
 const st=await p.locator('[role=status]').innerText();
 ok('X02 mostra total R$ 40,00 e os números', /R\$\s?40,00/.test(st) && st.includes('03') && st.includes('21'));
 ok('X03 mostra chave formatada, nome e banco', st.includes('(11) 94818-7124') && st.includes('HELLEN NUNES') && st.includes('Mercado Pago'), st.replace(/\n/g,' ').slice(0,160));
 await p.screenshot({path:S+'x_pag.png'});
 await p.click('text=Copiar código Pix'); await p.waitForSelector('text=Código copiado!'); const cod=await p.evaluate(()=>navigator.clipboard.readText());
 ok('X04 código copiado: CRC válido', cod.slice(-4)===crc(cod.slice(0,-4)), cod.slice(-8));
 ok('X05 código tem valor 40.00, chave +55 e nome', cod.includes('540540.00') && cod.includes('+5511948187124') && cod.includes('HELLEN NUNES'));
 ok('X06 código começa com 000201 e tem "br.gov.bcb.pix"', cod.startsWith('000201') && cod.includes('br.gov.bcb.pix'));
 await p.click('text=Copiar chave'); await p.waitForSelector('text=Copiada!'); ok('X07 copiar chave entrega +5511948187124', (await p.evaluate(()=>navigator.clipboard.readText()))==='+5511948187124');
 await p.click('summary:has-text("QR Code")'); await p.waitForSelector('img[alt="QR Code do Pix"]',{timeout:5000}); ok('X08 QR Code gerado (data:image)', (await p.locator('img[alt="QR Code do Pix"]').getAttribute('src')).startsWith('data:image/png'));
 await p.getByRole('button',{name:'Já paguei'}).click(); await p.waitForSelector('text=Boa sorte na Rifinha'); const zap=await p.locator('a:has-text("Enviar comprovante")').getAttribute('href'); ok('X09 "Já paguei" mostra o agradecimento e o botão abre o WhatsApp com números e valor', /wa\.me\//.test(zap) && decodeURIComponent(zap).includes('03, 21') && /comprovante/.test(decodeURIComponent(zap)), decodeURIComponent(zap).slice(0,120));
 await p.getByRole('button',{name:'Ver o Pix de novo'}).click(); await p.waitForSelector('text=Copiar código Pix');
 ok('X10 aviso: pagar dentro do tempo e enviar o comprovante', (await p.locator('text=Pague dentro do tempo').count())===1);
 await p.getByRole('button',{name:'Voltar'}).click(); await p.waitForSelector('text=Escolha seus números');
 // ---- admin
 await p.goto(B+'/rifinha'); await p.evaluate((x)=>{const a=new Date(Date.now()-26*3600*1000).toISOString(), b=new Date(Date.now()-5*60000).toISOString();
   localStorage.setItem('elevva-demo-rifinha',JSON.stringify([{numero:3,nome:'Ana Souza',telefone:'11912345678',pago:false,created_at:a},{numero:21,nome:'Ana Souza',telefone:'11912345678',pago:false,created_at:a},{numero:9,nome:'Bia Lima',telefone:'21977776666',pago:false,created_at:b},{numero:30,nome:'Caio',telefone:'21966665555',pago:true,created_at:b}]));
   localStorage.removeItem('elevva-demo-rifinha-pix')},0);
 await p.goto(B+'/login'); await p.waitForSelector('text=Modo demonstração'); await p.click('button:has-text("Ana")'); await p.waitForTimeout(800);
 await p.goto(B+'/rifinha-admin'); await p.waitForSelector('text=Copiar modelo');
 ok('Y01 sem Pix: aviso para cadastrar', (await p.locator('text=Cadastre sua chave Pix').count())===1);
 await p.click('button:has-text("Configurar Pix")'); await p.waitForSelector('text=Chave Pix da rifinha');
 await p.fill('input[placeholder="(11) 90000-0000"]','123'); await p.fill('input[placeholder="Como aparece no banco"]','Hellen Nunes'); await p.click('button:has-text("Salvar Pix")');
 ok('Y02 chave inválida bloqueada', (await p.locator('[role=alert]').innerText()).includes('inválida'));
 await p.fill('input[placeholder="(11) 90000-0000"]','(11) 94818-7124'); await p.fill('input[placeholder="Mercado Pago"]','Mercado Pago'); await p.click('button:has-text("Salvar Pix")'); await p.waitForSelector('text=Pix configurado');
 const cfg=await p.evaluate(()=>JSON.parse(localStorage.getItem('elevva-demo-rifinha-pix')));
 ok('Y03 salvou normalizado: +5511948187124 / HELLEN NUNES', cfg.chave==='+5511948187124' && cfg.recebedor==='HELLEN NUNES' && cfg.banco==='Mercado Pago', JSON.stringify(cfg));
 ok('Y04 cartão mostra celular formatado', (await p.locator('section:has-text("Pix configurado")').innerText()).includes('(11) 94818-7124'));
 await p.click('button:has-text("Pix de teste")'); await p.waitForTimeout(500); const t=await p.evaluate(()=>navigator.clipboard.readText());
 ok('Y05 Pix de teste: R$ 20,00 e CRC válido', t.includes('540520.00') && t.slice(-4)===crc(t.slice(0,-4)));
 ok('Y06 idade: reserva de 26 h destacada, de 5 min normal', (await p.locator('text=há 1 d sem pagar').count())===2 && (await p.locator('text=há 5 min sem pagar').count())===1);
 ok('Y07 pago não mostra "sem pagar"', (await p.locator('li:has-text("Caio")').innerText()).includes('sem pagar')===false);
 const cob=await p.locator('a[aria-label="Cobrar Bia Lima no WhatsApp"]').getAttribute('href'); const ct=decodeURIComponent(cob);
 ok('Y08 cobrar: WhatsApp da Bia (5521…), valor, chave e copia e cola', /wa\.me\/5521977776666/.test(cob) && ct.includes('R$ 20,00') && ct.includes('+5511948187124') && ct.includes('000201'), ct.slice(0,90));
 const cob2=decodeURIComponent(await p.locator('a[aria-label="Cobrar Ana Souza no WhatsApp"]').first().getAttribute('href'));
 ok('Y09 cobrar a Ana soma os 2 números dela (R$ 40,00)', cob2.includes('03, 21') && cob2.includes('R$ 40,00'), cob2.slice(0,100));
 const pixcol=cob2.split('\n').find(l=>l.startsWith('000201')); ok('Y10 copia e cola da cobrança com valor 40.00 e CRC válido', pixcol && pixcol.includes('540540.00') && pixcol.slice(-4)===crc(pixcol.slice(0,-4)));
 ok('Y11 "pagar todos" só aparece para quem tem mais de um número', (await p.locator('button[aria-label^="Marcar todos os números de Ana"]').count())===2 && (await p.locator('button[aria-label^="Marcar todos os números de Bia"]').count())===0);
 await p.locator('button[aria-label^="Marcar todos os números de Ana"]').first().click(); await p.waitForTimeout(700);
 const pagos=await p.evaluate(()=>JSON.parse(localStorage.getItem('elevva-demo-rifinha')).filter(x=>x.nome==='Ana Souza').every(x=>x.pago));
 ok('Y12 pagar todos marca 03 e 21 de uma vez', pagos);
 ok('Y13 totais: 2 pagos+1 = 3 pagos; R$ 60,00 recebido', /R\$\s?60,00/.test(await p.locator('section[aria-live]').innerText()));
 await p.evaluate(()=>{}); await p.screenshot({path:S+'x_admin.png',fullPage:false});
 for (const w of [320,390,1280]) { await p.setViewportSize({width:w,height:900}); const sw=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]); ok(`Y14 sem rolagem horizontal ${w}px`, sw[0]<=sw[1], sw.join('/')); }
 ok('Z01 sem erros de console', errs.length===0, errs.slice(0,2).join('|'));
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n').slice(0,4).join(' | ')); process.exit(1)});
