// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs=require('fs'); const AXE=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
const PIX={tipo:'telefone',chave:'+5511948187124',recebedor:'HELLEN NUNES',cidade:'BRASIL',banco:'Mercado Pago',contato_nome:'Eduardo',contato_whatsapp:'5511959138332'};
(async()=>{
 const br=await chromium.launch(); const ctx=await br.newContext({viewport:{width:390,height:900},deviceScaleFactor:2,permissions:['clipboard-read','clipboard-write']});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())}); const S=E2E_OUT;
 const reservar=async(pg,nums,nome,tel)=>{ for(const n of nums) await pg.click(`button[aria-label="Número ${String(n).padStart(2,'0')}, disponível"]`); await pg.fill('input[autocomplete=name]',nome); await pg.fill('input[type=tel]',tel); await pg.getByRole('button',{name:/Reservar/}).click(); await pg.waitForSelector('text=Números reservados!'); };
 const limpo=async(pg,pix)=>{ await pg.goto(B+'/rifinha'); await pg.evaluate(x=>{localStorage.clear(); if(x) localStorage.setItem('elevva-demo-rifinha-pix',JSON.stringify(x))},pix); await pg.reload(); await pg.waitForSelector('text=Escolha seus números'); };
 await limpo(p,PIX); await reservar(p,[3,21],'Ana Souza','(11) 91234-5678');
 // ---- antes de clicar
 const btn=p.getByRole('button',{name:'Já paguei'});
 ok('G01 "Já paguei" é um botão (não abre o WhatsApp direto)', (await btn.count())===1 && (await p.locator('a[href*="wa.me"]').count())===0);
 ok('G02 antes de clicar não há "Boa sorte"', (await p.locator('text=Boa sorte na Rifinha').count())===0);
 // ---- clicar
 await btn.dblclick(); await p.waitForSelector('text=Boa sorte na Rifinha'); await p.waitForTimeout(700);
 const t=await p.locator('[role=status]').innerText();
 ok('G03 mostra agradecimento com o primeiro nome', t.includes('Obrigado, Ana!'), t.split('\n')[0]);
 ok('G04 mostra "Boa sorte na Rifinha!"', t.includes('Boa sorte na Rifinha!'));
 ok('G05 mostra os números reservados (03 e 21)', /03/.test(t) && /21/.test(t));
 ok('G06 explica o último passo e cita o Eduardo', t.includes('envie o comprovante do Pix para Eduardo') && t.includes('números ficam garantidos'));
 const link=p.locator('a:has-text("Enviar comprovante no WhatsApp")'); const href=await link.getAttribute('href'); const msg=decodeURIComponent(href);
 ok('G07 botão do WhatsApp abre a conversa do Eduardo', href.startsWith('https://wa.me/5511959138332?text='), href.slice(0,42));
 ok('G08 mensagem pronta com números, valor e nome', msg.includes('Olá, Eduardo!') && msg.includes('03, 21') && /R\$\s?40,00/.test(msg) && msg.includes('Ana Souza') && /comprovante/i.test(msg), msg.slice(30,150));
 ok('G09 botão abre em nova aba, seguro (noopener)', (await link.getAttribute('target'))==='_blank' && /noreferrer/.test(await link.getAttribute('rel')));
 ok('G10 ícone do WhatsApp no botão', (await link.locator('svg').count())===1);
 ok('G11 a tela de agradecimento NÃO repete o código Pix', (await p.locator('text=Copiar código Pix').count())===0);
 ok('G12 avisa para quem vai o comprovante', t.includes('O comprovante vai para Eduardo, (11) 95913-8332'));
 await p.screenshot({path:S+'ag_tela.png'});
 // ---- recarregar mantém
 await p.reload(); await p.waitForSelector('text=Boa sorte na Rifinha',{timeout:6000}); ok('G13 recarregar a página mantém a tela de agradecimento', (await p.locator('a:has-text("Enviar comprovante no WhatsApp")').count())===1);
 // ---- voltar ao Pix
 await p.getByRole('button',{name:'Ver o Pix de novo'}).click(); await p.waitForSelector('text=Copiar código Pix'); ok('G14 "Ver o Pix de novo" volta ao pagamento', (await p.locator('text=Boa sorte na Rifinha').count())===0);
 await p.reload(); await p.waitForSelector('text=Copiar código Pix',{timeout:6000}); ok('G15 e recarregar continua no Pix (não no agradecimento)', (await p.locator('text=Boa sorte na Rifinha').count())===0);
 // ---- reservar mais limpa
 await p.getByRole('button',{name:'Já paguei'}).click(); await p.waitForSelector('text=Boa sorte na Rifinha'); await p.getByRole('button',{name:'Voltar'}).click(); await p.waitForSelector('text=Escolha seus números'); await p.getByRole('button',{name:'Dispensar este aviso'}).click();
 await p.reload(); await p.waitForSelector('text=Escolha seus números'); ok('G16 "Voltar" + "Dispensar" limpa tudo (volta à grade e continua assim)', (await p.locator('text=Boa sorte na Rifinha').count())===0 && (await p.locator('text=Números reservados!').count())===0);
 // ---- liberados pela equipe
 await p.evaluate(()=>{localStorage.setItem('elevva-rifinha-pagamento',JSON.stringify({numeros:[7],nome:'Bia Lima',zap:null,pix:{tipo:'telefone',chave:'+5511948187124',recebedor:'HELLEN NUNES',cidade:'BRASIL',contato_nome:'Eduardo',contato_whatsapp:'5511959138332'},jaPaguei:true,quando:Date.now()})); localStorage.setItem('elevva-demo-rifinha','[]')}); await p.reload(); await p.waitForSelector('text=Escolha seus números',{timeout:6000}); await p.waitForTimeout(500);
 ok('G17 se a equipe liberou os números, o agradecimento guardado some', (await p.locator('text=Boa sorte na Rifinha').count())===0);
 // ---- sem contato definido: usa o WhatsApp da loja
 const PIX2={...PIX,contato_nome:null,contato_whatsapp:null}; await limpo(p,PIX2); await reservar(p,[5],'Caio Nunes','11987654321'); await p.getByRole('button',{name:'Já paguei'}).click(); await p.waitForSelector('text=Boa sorte na Rifinha');
 const t2=await p.locator('[role=status]').innerText(); const h2=await p.locator('a:has-text("Enviar comprovante no WhatsApp")').getAttribute('href').catch(()=>null);
 ok('G18 sem contato definido: botão leva ao WhatsApp da loja', !!h2 && /^https:\/\/wa\.me\/55\d{10,11}\?text=/.test(h2) && !h2.includes('5511959138332'), (h2||'sem botão').slice(0,45));
 ok('G19 sem contato definido: texto diz "nosso atendimento"', t2.includes('para o nosso atendimento'));
 // ---- sem Pix configurado: não existe "Já paguei", só falar no WhatsApp
 await limpo(p,null); await reservar(p,[8],'Dani Reis','21955554444');
 ok('G20 sem Pix configurado: não há "Já paguei", há "Falar no WhatsApp"', (await p.getByRole('button',{name:'Já paguei'}).count())===0 && (await p.locator('a:has-text("Falar no WhatsApp")').count())===1);
 // ---- acessibilidade e layout
 await limpo(p,PIX); await reservar(p,[3,21],'Ana Souza','(11) 91234-5678'); await p.getByRole('button',{name:'Já paguei'}).click(); await p.waitForSelector('text=Boa sorte na Rifinha'); await p.waitForTimeout(600);
 await p.evaluate(AXE); const ax=await p.evaluate(async()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}})).violations.map(v=>v.id+'('+v.nodes.length+')')); ok('G21 acessibilidade (axe) da tela de agradecimento', ax.length===0, ax.join(','));
 for (const w of [320,390,768,1440]) { await p.setViewportSize({width:w,height:860}); const sw=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]); ok(`G22 sem rolagem horizontal ${w}px`, sw[0]<=sw[1], sw.join('/')); }
 // ---- 10 números: chips quebram linha sem estourar
 await p.setViewportSize({width:320,height:860}); await limpo(p,PIX); await reservar(p,[1,2,4,5,6,8,9,10,11,12],'Ana Souza','(11) 91234-5678'); await p.getByRole('button',{name:'Já paguei'}).click(); await p.waitForSelector('text=Boa sorte na Rifinha'); const sw2=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]); ok('G23 com 10 números em 320px sem rolagem lateral', sw2[0]<=sw2[1], sw2.join('/'));
 ok('G24 sem erros de console', errs.length===0, errs.slice(0,2).join('|'));
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n').slice(0,3).join(' | ')); process.exit(1)});
