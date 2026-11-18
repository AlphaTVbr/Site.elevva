// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright');
const B=E2E_BASE; const R=[]; const ok=(n,c,x='')=>R.push([c?'OK ':'FALHA',n,x]);
(async()=>{
 const br=await chromium.launch(); const ctx=await br.newContext({viewport:{width:390,height:900},deviceScaleFactor:2,permissions:['clipboard-read','clipboard-write']});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 const S=E2E_OUT;
 await p.goto(B+'/rifinha-admin'); await p.waitForTimeout(1200); ok('A01 sem login -> /login', p.url().endsWith('/login'));
 await p.goto(B+'/login'); await p.waitForSelector('text=Modo demonstração'); await p.click('button:has-text("Bruno")'); await p.waitForTimeout(800);
 await p.goto(B+'/rifinha-admin'); await p.waitForTimeout(1200); ok('A02 vendedor -> redireciona', /\/painel\/pedidos/.test(p.url()), p.url());
 await p.evaluate(()=>localStorage.clear());
 const agora=new Date().toISOString();
 await p.goto(B+'/rifinha'); await p.evaluate(a=>localStorage.setItem('elevva-demo-rifinha',JSON.stringify([
  {numero:3,nome:'Ana Souza',telefone:'21912345678',pago:true,created_at:a},{numero:7,nome:'Bia Lima',telefone:'21977776666',pago:false,created_at:a},{numero:12,nome:'Caio Nunes',telefone:'21966665555',pago:false,created_at:a},{numero:22,nome:'Ana Souza',telefone:'21912345678',pago:false,created_at:a}])),agora);
 await p.goto(B+'/login'); await p.waitForSelector('text=Modo demonstração'); await p.click('button:has-text("Ana")'); await p.waitForTimeout(800);
 await p.goto(B+'/rifinha-admin'); await p.waitForSelector('text=Copiar modelo');
 const stats=await p.locator('section[aria-live]').innerText();
 ok('B01 reservados 4/40', stats.includes('4/40'), stats.replace(/\n/g,' '));
 ok('B02 pagos 1; recebido R$ 20,00; a receber R$ 60,00', /Pagos/.test(stats) && /R\$\s?20,00/.test(stats) && /R\$\s?60,00/.test(stats));
 ok('B03 40 linhas (4 reservadas + 36 livres)', (await p.locator('ol').last().locator('li').count())===40 && (await p.locator('li >> text=Livre').count())===36);
 await p.screenshot({path:S+'r_admin.png'});
 // modelo copiado
 await p.click('button:has-text("Copiar modelo")'); await p.waitForSelector('text=Copiado!'); const t=await p.evaluate(()=>navigator.clipboard.readText());
 const L=t.split('\n');
 ok('B04 modelo começa como o original', L[0]==='ELEVVA PHARMA SHOP' && L[2]==='✨ RIFINHA! ✨', L.slice(0,3).join(' | '));
 ok('B05 prêmios 1º/2º/3º', t.includes('🥇 1º PRÊMIO: a gente seleciona no site') && t.includes('🥈 2º PRÊMIO: a gente seleciona no site (a que estiver disponível em estoque).') && t.includes('🥉 3º PRÊMIO: a gente seleciona no site'));
 ok('B06 valor R$ 20,00 por número', t.includes('🎟️ VALOR: R$ 20,00 por número'));
 ok('B07 "LISTA DA RIFINHA – 40 NÚMEROS"', t.includes('🎟️ LISTA DA RIFINHA – 40 NÚMEROS'));
 const nums=L.filter(l=>/^\d\d -/.test(l)); ok('B08 40 linhas numeradas 01 a 40', nums.length===40 && nums[0].startsWith('01 -') && nums[39].startsWith('40 -'), nums.length+'');
 ok('B09 números reservados com nome; livres só "NN -"', nums[2]==='03 - Ana Souza' && nums[6]==='07 - Bia Lima' && nums[0]==='01 -' && nums[21]==='22 - Ana Souza', [nums[0],nums[2],nums[6]].join(' / '));
 ok('B10 termina com frete', L[L.length-1]==='📦 Frete por conta do ganhador.');
 ok('B11 telefones NÃO vão no texto do grupo', !/9\d{4}-?\d{4}/.test(t));
 // marcar pago
 await p.click('button[aria-label="Marcar número 07 como pago"]'); await p.waitForTimeout(500);
 ok('B12 marcar 07 como pago atualiza o recebido (R$ 40,00)', /R\$\s?40,00/.test(await p.locator('section[aria-live]').innerText()));
 await p.click('button[aria-label="Número 07 pago. Desmarcar"]'); await p.waitForTimeout(500);
 ok('B13 desmarcar volta a R$ 20,00', /R\$\s?20,00/.test(await p.locator('section[aria-live]').innerText()));
 // liberar
 await p.click('button[aria-label="Liberar número 12"]'); await p.waitForSelector('text=Liberar o número 12?'); await p.click('button:has-text("Cancelar")'); await p.waitForTimeout(400);
 ok('B14 cancelar mantém o número 12', (await p.locator('button[aria-label="Liberar número 12"]').count())===1);
 await p.click('button[aria-label="Liberar número 12"]'); await p.click('button:has-text("Liberar número")'); await p.waitForTimeout(700);
 ok('B15 liberar 12 -> fica livre e total 3/40', (await p.locator('button[aria-label="Liberar número 12"]').count())===0 && (await p.locator('section[aria-live]').innerText()).includes('3/40'));
 const ocup=await p.evaluate(()=>JSON.parse(localStorage.getItem('elevva-demo-rifinha')).map(x=>x.numero));
 ok('B16 12 realmente saiu da base e pode ser reservado de novo', !ocup.includes(12));
 // layout
 for (const w of [320,390,1280]) { await p.setViewportSize({width:w,height:900}); const sw=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]); ok(`B17 sem rolagem horizontal ${w}px`, sw[0]<=sw[1], sw.join('/')); }
 await p.setViewportSize({width:390,height:900});
 // zerar
 await p.getByRole('button',{name:'Zerar rifinha'}).click(); await p.waitForSelector('text=Zerar a rifinha?');
 ok('B18 zerar: mostra quantidade e botão travado', (await p.locator('text=3 números reservados').count())===1 && await p.locator('button:has-text("Zerar tudo")').isDisabled());
 await p.fill('input[placeholder=LIMPAR]','LIMPAR'); await p.click('button:has-text("Zerar tudo")'); await p.waitForTimeout(800);
 ok('B19 zerar libera tudo (0/40) e some o botão', (await p.locator('section[aria-live]').innerText()).includes('0/40') && (await p.getByRole('button',{name:'Zerar rifinha'}).count())===0);
 ok('B20 sem erros de console', errs.length===0, errs.slice(0,2).join('|'));
 await br.close(); console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('TOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO',e.message.split('\n')[0]); process.exit(1)});
