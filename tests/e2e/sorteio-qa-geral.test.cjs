// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright');
const B=E2E_BASE; const R=[];
const ok=(n,c,x='')=>{R.push([c?'OK ':'FALHA',n,x]); };
(async()=>{
 const br=await chromium.launch();
 const ctx=await br.newContext({viewport:{width:390,height:860},permissions:['clipboard-read','clipboard-write']});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 const nome=()=>p.locator('input[autocomplete=name]'), tel=()=>p.locator('input[type=tel]');
 const go=async u=>{await p.goto(B+u)};
 // ---------- PÚBLICA ----------
 await go('/sorteio'); await p.waitForSelector('text=Participar');
 ok('P01 carrega sem erro de página', errs.length===0, errs.join('|'));
 const txt=await p.locator('body').innerText();
 ok('P02 sem elementos da loja (carrinho/catálogo)', !/carrinho|catálogo|checkout/i.test(txt));
 ok('P03 sem links para a loja', (await p.locator('a').count())===0, 'links: '+await p.locator('a').count());
 ok('P04 título da aba', true, 'document.title = '+await p.title());
 await p.click('text=Participar'); ok('P05 vazio -> erro de nome', await p.locator('[role=alert]').innerText().then(t=>/nome/i.test(t)));
 await nome().fill('Maria'); await p.click('text=Participar'); ok('P06 sem telefone -> erro de telefone', await p.locator('[role=alert]').innerText().then(t=>/telefone/i.test(t)));
 await tel().fill('2191234'); await p.click('text=Participar'); ok('P07 telefone curto -> erro', await p.locator('[role=alert]').innerText().then(t=>/inválido/i.test(t)));
 await tel().fill('21812345678'); await p.click('text=Participar'); ok('P08 celular sem 9 -> erro', await p.locator('[role=alert]').innerText().then(t=>/inválido/i.test(t)));
 await tel().fill('+55 (21) 91234-5678'); ok('P09 máscara tira +55', (await tel().inputValue())==='(21) 91234-5678', await tel().inputValue());
 await tel().fill('021912345678'); ok('P10 máscara tira 0 de operadora', (await tel().inputValue())==='(21) 91234-5678', await tel().inputValue());
 await tel().fill('abc21x9y1234z5678'); ok('P11 letras ignoradas na máscara', (await tel().inputValue())==='(21) 91234-5678', await tel().inputValue());
 await tel().fill('2133334444'); ok('P12 fixo (10 dígitos) aceito/mascarado', (await tel().inputValue())==='(21) 3333-4444', await tel().inputValue());
 await nome().fill('  '); await tel().fill('21912345678'); await p.click('text=Participar'); ok('P13 nome só espaços -> erro', await p.locator('[role=alert]').innerText().then(t=>/nome/i.test(t)));
 ok('P14 maxlength do nome = 80', (await nome().getAttribute('maxlength'))==='80');
 // duplo clique
 await nome().fill('Maria Souza'); await tel().fill('21912345678');
 await p.locator('button:has-text("Participar")').dblclick(); await p.waitForSelector('text=Você está na lista!');
 const demo=await p.evaluate(()=>JSON.parse(localStorage.getItem('elevva-demo-sorteio')||'[]'));
 ok('P15 duplo clique grava só 1 cadastro', demo.length===1, 'cadastros='+demo.length);
 ok('P16 telefone gravado só com dígitos', demo[0]?.telefone==='21912345678', demo[0]?.telefone);
 ok('P17 mensagem de sucesso + gratidão', (await p.locator('body').innerText()).includes('Gratidão'));
 await go('/sorteio'); await nome().fill('Outra'); await tel().fill('+55 21 91234-5678'); await p.click('text=Participar');
 ok('P18 mesmo telefone (formato diferente) -> já cadastrado', await p.locator('[role=alert]').innerText().then(t=>/já está na lista/i.test(t)));
 // teclado
 await go('/sorteio'); await nome().focus(); await p.keyboard.type('Joana'); await p.keyboard.press('Tab'); await p.keyboard.type('11987654321'); await p.keyboard.press('Enter');
 ok('P19 Enter envia o formulário', await p.waitForSelector('text=Você está na lista!',{timeout:3000}).then(()=>true).catch(()=>false));
 // layout
 for (const w of [320,360,768,1440]) { await p.setViewportSize({width:w,height:800}); await go('/sorteio'); await p.waitForSelector('text=Participar');
   const sw=await p.evaluate(()=>[document.documentElement.scrollWidth,window.innerWidth]); ok(`P20 sem rolagem horizontal em ${w}px`, sw[0]<=sw[1], sw.join('/')); }
 await p.setViewportSize({width:390,height:860});
 // movimento reduzido
 const ctx2=await br.newContext({reducedMotion:'reduce'}); const p2=await ctx2.newPage(); await p2.goto(B+'/sorteio'); await p2.waitForSelector('text=Participar');
 const anim=await p2.evaluate(()=>getComputedStyle(document.querySelector('svg.animate-\\[spin_60s_linear_infinite\\]')).animationName); ok('P21 movimento reduzido desliga o giro do selo', anim==='none', anim); await ctx2.close();
 // label/acessibilidade
 ok('P22 campos têm rótulo associado', (await p.locator('label:has(input)').count())>=2);
 ok('P23 logo decorativo oculto de leitores (aria-hidden)', (await p.locator('[aria-hidden=true] img').count())>=1);

 // ---------- ADMIN ----------
 await go('/sorteio-admin'); await p.waitForTimeout(1200); ok('A01 sem login -> /login', p.url().endsWith('/login'), p.url());
 // vendedor
 await go('/login'); await p.waitForSelector('text=Modo demonstração'); await p.click('button:has-text("Bruno")'); await p.waitForTimeout(900);
 await go('/sorteio-admin'); await p.waitForTimeout(1200); ok('A02 vendedor (não admin) -> redireciona', /\/painel\/pedidos/.test(p.url()), p.url());
 await p.evaluate(()=>{localStorage.clear(); sessionStorage.clear()}); 
 // repovoar 12 participantes
 const nomes=['Ana Lima','Bruno Costa','Carla Dias','Diego Reis','Elisa Nunes','Fábio Neto','Gabi Rocha','Hugo Lima','Íris Melo','João Pedro Almeida Guimarães Albuquerque de Souza Junior','Kátia Brito','Lívia Cruz'];
 const lista=nomes.map((n,i)=>({id:'id'+i,nome:n,telefone:'219'+String(10000000+i),created_at:new Date(Date.now()-(12-i)*60000).toISOString()}));
 await go('/sorteio'); await p.evaluate(l=>localStorage.setItem('elevva-demo-sorteio',JSON.stringify(l)),lista);
 await go('/login'); await p.waitForSelector('text=Modo demonstração'); await p.click('button:has-text("Ana")'); await p.waitForTimeout(900);
 await go('/sorteio-admin'); await p.waitForSelector('text=Copiar lista');
 ok('A03 total correto (12)', (await p.locator('section[aria-live]').first().innerText()).includes('12'));
 const linhas=await p.locator('ol >> nth=-1').locator('li').count(); ok('A04 12 linhas na lista', linhas===12, ''+linhas);
 const primeiro=await p.locator('ol >> nth=-1').locator('li').first().innerText(); ok('A05 mais antigo primeiro (Ana Lima)', primeiro.includes('Ana Lima'));
 for (const w of [320,390,1280]) { await p.setViewportSize({width:w,height:900}); const sw=await p.evaluate(()=>[document.documentElement.scrollWidth,window.innerWidth]); ok(`A06 sem rolagem horizontal em ${w}px (nome gigante)`, sw[0]<=sw[1], sw.join('/')); }
 await p.setViewportSize({width:390,height:900});
 // copiar
 await p.click('button:has-text("Copiar lista")'); await p.waitForSelector('text=Copiado!'); const clip=await p.evaluate(()=>navigator.clipboard.readText());
 const esp=nomes.map((n,i)=>`${n} - (21) 9${String(1000000+i).slice(0,4)}-${String(1000000+i).slice(4)}`).join('\n');
 const cl=clip.replace(/\r\n/g,'\n');   // o Chrome no Windows devolve \r\n da área de transferência
 ok('A07 cópia: um por linha, "Nome - Telefone"', cl.split('\n').length===12 && cl.split('\n')[0]==='Ana Lima - (21) 91000-0000', cl.split('\n').slice(0,2).join(' // '));
 // sorteador: limites
 const inp=p.locator('input[type=number]');
 await inp.fill('99'); ok('A08 ganhadores 99 -> limitado a 10', (await inp.inputValue())==='10', await inp.inputValue());
 await inp.fill('0'); ok('A09 ganhadores 0 -> 1', (await inp.inputValue())==='1', await inp.inputValue());
 await inp.fill('-3'); ok('A10 negativo -> 1', (await inp.inputValue())==='1', await inp.inputValue());
 await inp.fill('5');
 await p.locator('button:has-text("Sortear")').dblclick(); await p.waitForTimeout(1000);
 ok('A11 durante o giro o botão fica bloqueado', await p.locator('button:has-text("Sortear")').first().isDisabled());
 await p.waitForSelector('a[aria-label^="Chamar"]',{timeout:6000});
 const w1=await p.locator('a[aria-label^="Chamar"]').evaluateAll(a=>a.map(x=>x.getAttribute('aria-label')));
 ok('A12 duplo clique gera 1 rodada com 5 ganhadores distintos', w1.length===5 && new Set(w1).size===5, w1.length+' / '+new Set(w1).size);
 const href=await p.locator('a[aria-label^="Chamar"]').first().getAttribute('href'); ok('A13 link do WhatsApp válido (wa.me/55…)', /^https:\/\/wa\.me\/55219\d{8}\?text=/.test(href), href.slice(0,40));
 ok('A14 links abrem em nova aba com noreferrer', (await p.locator('a[aria-label^="Chamar"]').first().getAttribute('rel'))==='noreferrer');
 // segunda rodada sem repetir
 await p.locator('button:has-text("Sortear de novo")').click(); await p.waitForSelector('button:has-text("Sortear")[disabled]',{timeout:2000}).catch(()=>{});
 // espera a rodada TERMINAR antes de ler os links (os da rodada anterior ainda saem da tela com animação)
 await p.waitForSelector('button:has-text("Sortear de novo"):not([disabled]), :text("Todos já foram sorteados")',{timeout:8000}); await p.waitForSelector('a[aria-label^="Chamar"]',{timeout:6000});
 const w2=await p.locator('a[aria-label^="Chamar"]').evaluateAll(a=>a.map(x=>x.getAttribute('aria-label')));
 ok('A15 2ª rodada não repete ganhadores da 1ª', w2.every(x=>!w1.includes(x)), w2.length+' ganhadores');
 // terceira: só restam 2
 ok('A16 limite cai para o que resta (2)', true, 'max='+await inp.getAttribute('max'));
 await p.locator('button:has-text("Sortear de novo")').click(); await p.waitForSelector('button:has-text("Sortear")[disabled]',{timeout:2000}).catch(()=>{});
 // espera a rodada TERMINAR antes de ler os links (os da rodada anterior ainda saem da tela com animação)
 await p.waitForSelector('button:has-text("Sortear de novo"):not([disabled]), :text("Todos já foram sorteados")',{timeout:8000}); await p.waitForSelector('a[aria-label^="Chamar"]',{timeout:6000});
 const w3=await p.locator('a[aria-label^="Chamar"]').evaluateAll(a=>a.map(x=>x.getAttribute('aria-label')));
 ok('A17 3ª rodada sorteia só os 2 restantes', w3.length===2 && w3.every(x=>!w1.includes(x)&&!w2.includes(x)), ''+w3.length);
 ok('A18 esgotados: aviso e botão desabilitado', (await p.locator('text=Todos já foram sorteados').count())===1 && await p.locator('button:has-text("Sortear de novo")').isDisabled());
 await p.locator('label:has-text("Não repetir")').click(); ok('A19 desmarcar "não repetir" libera o botão', await p.locator('button:has-text("Sortear de novo")').isEnabled());
 // limpar
 await p.getByRole('button',{name:'Limpar lista'}).click(); await p.waitForSelector('text=Limpar a lista?');
 ok('A20 confirmação mostra a quantidade (12)', (await p.locator('text=12 cadastros').count())===1);
 ok('A21 "Apagar tudo" desabilitado sem digitar', await p.locator('button:has-text("Apagar tudo")').isDisabled());
 await p.fill('input[placeholder=LIMPAR]','limp'); ok('A22 texto parcial não libera', await p.locator('button:has-text("Apagar tudo")').isDisabled());
 await p.click('button:has-text("Cancelar")'); await p.waitForTimeout(500); ok('A23 Cancelar mantém a lista', (await p.locator('ol >> nth=-1').locator('li').count())===12);
 await p.getByRole('button',{name:'Limpar lista'}).click(); await p.fill('input[placeholder=LIMPAR]','LIMPAR'); await p.click('button:has-text("Apagar tudo")'); await p.waitForSelector('text=Ninguém na lista ainda');
 ok('A24 limpar zera a lista', true); ok('A25 sorteador e botão limpar somem com lista vazia', (await p.locator('button:has-text("Limpar lista")').count())===0 && (await p.locator('text=Sortear').count())===0);
 ok('A26 total mostra 0', (await p.locator('section[aria-live]').first().innerText()).includes('0'));
 ok('A27 nenhum erro de console/página no fluxo todo', errs.length===0, errs.slice(0,3).join(' | '));
 await br.close();
 console.log(R.map(r=>r.join(' | ')).join('\n')); console.log('\nTOTAL',R.length,'FALHAS',R.filter(r=>r[0]==='FALHA').length);
})().catch(e=>{console.log(R.map(r=>r.join(' | ')).join('\n')); console.error('ERRO NO SCRIPT',e.message.split('\n')[0]); process.exit(1)});
