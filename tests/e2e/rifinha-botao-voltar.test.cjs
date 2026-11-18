// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs=require('fs'); const AXE=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
const PIX={tipo:'telefone',chave:'+5511948187124',recebedor:'HELLEN NUNES',cidade:'BRASIL',banco:'Mercado Pago',contato_nome:'Eduardo',contato_whatsapp:'5511959138332'};
(async()=>{
 const br=await chromium.launch(); const ctx=await br.newContext({viewport:{width:390,height:700},deviceScaleFactor:2,permissions:['clipboard-read','clipboard-write']});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())}); const S=E2E_OUT;
 const limpo=async()=>{ await p.goto(B+'/rifinha'); await p.evaluate(x=>{localStorage.clear(); localStorage.setItem('elevva-demo-rifinha-pix',JSON.stringify(x))},PIX); await p.reload(); await p.waitForSelector('text=Escolha seus números'); };
 const reservar=async(nums,nome,tel)=>{ for(const n of nums) await p.click(`button[aria-label="Número ${String(n).padStart(2,'0')}, disponível"]`); await p.fill('input[autocomplete=name]',nome); await p.fill('input[type=tel]',tel); await p.getByRole('button',{name:/Reservar/}).click(); await p.waitForSelector('text=Números reservados!'); await p.waitForTimeout(650); };
 const voltarBtn=()=>p.getByRole('button',{name:'Voltar'});
 await limpo(); await reservar([23],'Patrick Alves','(21) 97470-6670');
 ok('V01 não existe mais o botão "Reservar mais números"', (await p.locator('text=Reservar mais números').count())===0);
 ok('V02 existe o botão flutuante "Voltar"', (await voltarBtn().count())===1);
 const pos=await voltarBtn().evaluate(b=>{const w=b.parentElement; return {fixed:getComputedStyle(w).position, grad:getComputedStyle(b).backgroundImage.includes('gradient'), box:b.getBoundingClientRect().toJSON(), vh:innerHeight, vw:innerWidth}});
 ok('V03 é flutuante (position: fixed) e colorido (degradê)', pos.fixed==='fixed' && pos.grad, JSON.stringify({fixed:pos.fixed,grad:pos.grad}));
 ok('V04 aparece dentro da tela, embaixo e centralizado', pos.box.bottom<=pos.vh && pos.box.top>pos.vh*0.7 && Math.abs((pos.box.left+pos.box.right)/2-pos.vw/2)<3, `top=${Math.round(pos.box.top)} bottom=${Math.round(pos.box.bottom)} de ${pos.vh}`);
 await p.evaluate(()=>window.scrollTo(0,0)); await p.waitForTimeout(200); let b1=await voltarBtn().boundingBox(); await p.evaluate(()=>window.scrollTo(0,document.body.scrollHeight)); await p.waitForTimeout(200); let b2=await voltarBtn().boundingBox();
 ok('V05 continua no mesmo lugar da tela ao rolar a página', Math.abs(b1.y-b2.y)<2, `${Math.round(b1.y)} -> ${Math.round(b2.y)}`);
 const fim=await p.evaluate(()=>{ const ult=[...document.querySelectorAll('[role=status] p')].pop().getBoundingClientRect().bottom; const btn=document.querySelector('button[aria-label^="Voltar"]').getBoundingClientRect().top; return {ult,btn}});
 ok('V06 no fim da página o botão não cobre o último texto', fim.ult<=fim.btn+1, `último texto termina em ${Math.round(fim.ult)}, botão começa em ${Math.round(fim.btn)}`);
 await p.screenshot({path:S+'vb_pag.png'});
 // ---- voltar mantém a reserva
 await voltarBtn().click(); await p.waitForSelector('text=Escolha seus números');
 const banner=p.locator('[aria-label="Reserva aguardando pagamento"]');
 ok('V07 "Voltar" leva à escolha de números', (await p.locator('text=Números reservados!').count())===0);
 const tb=await banner.innerText(); ok('V08 aviso fixo: "Aguardando pagamento / Número 23 (R$ 20,00)"', /Aguardando pagamento/.test(tb) && /Número 23/.test(tb) && /R\$\s?20,00/.test(tb), tb.replace(/\n/g,' '));
 ok('V09 o número 23 continua ocupado na grade', await p.locator('button[aria-label="Número 23, ocupado"]').isDisabled());
 await p.evaluate(()=>window.scrollTo(0,900)); await p.waitForTimeout(300); const bb=await banner.boundingBox(); ok('V10 o aviso fica grudado no topo ao rolar a grade', bb && bb.y>=0 && bb.y<40, 'y='+Math.round(bb?.y));
 await p.screenshot({path:S+'vb_banner.png'});
 // ---- ver pagamento
 await p.getByRole('button',{name:'Ver pagamento'}).click(); await p.waitForSelector('text=Copiar código Pix'); ok('V11 "Ver pagamento" volta ao Pix com o mesmo número e valor', (await p.locator('[role=status]').innerText()).includes('23') && /R\$\s?20,00/.test(await p.locator('[role=status]').innerText()));
 // ---- reservar mais com o MESMO telefone: soma
 await voltarBtn().click(); await p.waitForSelector('text=Escolha seus números'); await p.click('button[aria-label="Número 07, disponível"]'); await p.getByRole('button',{name:/Reservar/}).click(); await p.waitForSelector('text=Números reservados!'); await p.waitForTimeout(650);
 const st=await p.locator('[role=status]').innerText(); ok('V12 mais um número com o mesmo telefone: pagamento único com 07 e 23', st.includes('07') && st.includes('23') && /R\$\s?40,00/.test(st), st.replace(/\n/g,' ').slice(0,90));
 const cod=await (async()=>{ await p.click('text=Copiar código Pix'); await p.waitForSelector('text=Código copiado!'); return p.evaluate(()=>navigator.clipboard.readText()); })();
 ok('V13 o código Pix já vem com R$ 40,00', cod.includes('540540.00'), cod.slice(60,90));
 // ---- "Já paguei" e voltar: o aviso leva de volta ao agradecimento
 await p.getByRole('button',{name:'Já paguei'}).click(); await p.waitForSelector('text=Boa sorte na Rifinha'); await p.waitForTimeout(650);
 ok('V14 o botão flutuante também existe na tela de agradecimento', (await voltarBtn().count())===1 && (await p.locator('text=Reservar mais números').count())===0);
 await voltarBtn().click(); await p.waitForSelector('text=Escolha seus números'); await p.getByRole('button',{name:'Ver pagamento'}).click(); await p.waitForSelector('text=Boa sorte na Rifinha'); ok('V15 "Ver pagamento" volta exatamente ao agradecimento', true);
 // ---- telefone DIFERENTE: não soma
 await voltarBtn().click(); await p.waitForSelector('text=Escolha seus números'); await p.click('button[aria-label="Número 15, disponível"]'); await p.fill('input[type=tel]','(11) 98888-7777'); await p.fill('input[autocomplete=name]','Bia Lima'); await p.getByRole('button',{name:/Reservar/}).click(); await p.waitForSelector('text=Números reservados!'); await p.waitForTimeout(650);
 const st2=await p.locator('[role=status]').innerText(); ok('V16 telefone diferente: pagamento só do número novo (15), sem misturar', st2.includes('15') && !st2.includes('23') && /R\$\s?20,00/.test(st2), st2.replace(/\n/g,' ').slice(0,70));
 // ---- dispensar
 await voltarBtn().click(); await p.waitForSelector('text=Escolha seus números'); await p.getByRole('button',{name:'Dispensar este aviso'}).click(); await p.waitForTimeout(300);
 ok('V17 "Dispensar" some com o aviso', (await banner.count())===0); await p.reload(); await p.waitForSelector('text=Escolha seus números'); ok('V18 e não volta ao recarregar', (await p.locator('text=Números reservados!').count())===0 && (await banner.count())===0);
 // ---- recarregar com o aviso na tela: volta ao pagamento (o navegador pode recarregar quando a pessoa vai ao app do banco)
 await limpo(); await reservar([5],'Caio Nunes','(11) 91234-5678'); await voltarBtn().click(); await p.waitForSelector('text=Escolha seus números'); await p.reload(); await p.waitForSelector('text=Números reservados!',{timeout:6000});
 ok('V19 recarregar a página volta para a tela de pagamento (nada se perde)', (await p.locator('text=Copiar código Pix').count())===1);
 // ---- equipe liberou o número enquanto o aviso estava na tela
 await p.getByRole('button',{name:'Voltar'}).click(); await p.waitForSelector('text=Escolha seus números'); await p.evaluate(()=>localStorage.setItem('elevva-demo-rifinha','[]')); await p.reload(); await p.waitForSelector('text=Escolha seus números'); await p.waitForTimeout(600);
 ok('V20 se a equipe liberar o número, o aviso some sozinho', (await banner.count())===0 && (await p.locator('text=Números reservados!').count())===0);
 // ---- toque duplo no Voltar
 await limpo(); await reservar([8],'Dani Reis','(21) 95555-4444'); await voltarBtn().dblclick(); await p.waitForSelector('text=Escolha seus números'); await p.waitForTimeout(700); ok('V21 toque duplo no "Voltar" não faz nada estranho (fica na escolha, com o aviso)', (await p.locator('text=Escolha seus números').count())===1 && (await banner.count())===1);
 // ---- acessibilidade + layout
 await limpo(); await reservar([8],'Dani Reis','(21) 95555-4444'); await p.evaluate(AXE); const ax=await p.evaluate(async()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}})).violations.map(v=>v.id+'('+v.nodes.length+')')); ok('V22 acessibilidade (axe) com o botão flutuante', ax.length===0, ax.join(','));
 await voltarBtn().click(); await p.waitForSelector('text=Escolha seus números'); await p.evaluate(AXE); const ax2=await p.evaluate(async()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa']}})).violations.map(v=>v.id+'('+v.nodes.length+')')); ok('V23 acessibilidade (axe) com o aviso no topo', ax2.length===0, ax2.join(','));
 for (const w of [320,390,768,1440]) { await p.setViewportSize({width:w,height:700}); const sw=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]); ok(`V24 sem rolagem horizontal ${w}px`, sw[0]<=sw[1], sw.join('/')); }
 ok('V25 sem erros de console', errs.length===0, errs.slice(0,2).join('|'));
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n').slice(0,3).join(' | ')); process.exit(1)});
