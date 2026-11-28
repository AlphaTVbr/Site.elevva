// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs=require('fs'); const AXE=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const B=E2E_BASE; const PIX={tipo:'telefone',chave:'+5511948187124',recebedor:'HELLEN NUNES',cidade:'BRASIL',banco:'Mercado Pago'};
const R = []; const ok = (n, c, x = '') => R.push([c ? 'OK ' : 'FALHA', n, x])
;(async()=>{ const br=await chromium.launch(); const ctx=await br.newContext({viewport:{width:390,height:900}}); const p=await ctx.newPage();
 try {
  // cada violação grave (WCAG A/AA) vira uma FALHA; a tela sem violações vira um OK
  const scan=async(nome)=>{ await p.evaluate(AXE); const r=await p.evaluate(async()=>await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}));
    for(const v of r.violations) ok(`${nome}: ${v.id} (${v.nodes.length} nó(s))`, false, `${v.impact}: ${v.help}`);
    ok(`${nome} sem violações WCAG A/AA`, r.violations.length === 0); };
  await p.goto(B+'/sorteio'); await p.waitForSelector('text=Participar'); await p.waitForTimeout(600); await scan('/sorteio');
  await p.fill('input[autocomplete=name]','Ana'); await p.fill('input[type=tel]','11912345678'); await p.click('text=Participar'); await p.waitForSelector('text=Você está na lista!'); await scan('/sorteio (sucesso)');
  await p.goto(B+'/rifinha'); await p.evaluate(x=>{localStorage.setItem('elevva-demo-rifinha-pix',JSON.stringify(x))},PIX); await p.reload(); await p.waitForSelector('text=Escolha seus números'); await p.waitForTimeout(600); await scan('/rifinha');
  await p.click('button[aria-label="Número 03, disponível"]'); await p.fill('input[autocomplete=name]','Ana'); await p.fill('input[type=tel]','11912345678'); await p.getByRole('button',{name:/Reservar/}).click(); await p.waitForSelector('text=Já paguei'); await p.waitForTimeout(1200); await scan('/rifinha (pagamento Pix)');
  await p.click('summary:has-text("QR Code")'); await p.waitForSelector('img[alt="QR Code do Pix"]'); await scan('/rifinha (QR aberto)');
  await p.goto(B+'/login'); await p.waitForSelector('text=Modo demonstração'); await p.click('button:has-text("Ana")'); await p.waitForTimeout(800);
  await p.goto(B+'/rifinha-admin'); await p.waitForSelector('text=Copiar modelo'); await p.waitForTimeout(500); await scan('/rifinha-admin');
  await p.click('button:has-text("Editar")'); await p.waitForSelector('text=Chave Pix da rifinha'); await scan('/rifinha-admin (editar Pix)');
  await p.goto(B+'/sorteio-admin'); await p.waitForSelector('text=Copiar lista').catch(()=>{}); await p.waitForTimeout(500); await scan('/sorteio-admin');
 } finally { await br.close(); }
 console.log(R.map((r)=>r.join(' | ')).join('\n')); console.log('TOTAL', R.length, 'FALHAS', R.filter((r)=>r[0]==='FALHA').length)
})().catch((e)=>{ console.log('ERRO', e.message.split('\n')[0]); process.exit(1) });
