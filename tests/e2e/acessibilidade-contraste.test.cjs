// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs=require('fs'); const AXE=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8'); const B=E2E_BASE;
const PIX={tipo:'telefone',chave:'+5511948187124',recebedor:'HELLEN NUNES',cidade:'BRASIL',banco:'Mercado Pago',contato_nome:'Eduardo',contato_whatsapp:'5511959138332'};
const R = []; const ok = (n, c, x = '') => R.push([c ? 'OK ' : 'FALHA', n, x])
;(async()=>{ const br=await chromium.launch(); const p=await (await br.newContext({viewport:{width:390,height:860}})).newPage();
 try {
  await p.goto(B+'/rifinha'); await p.evaluate(x=>{localStorage.clear(); localStorage.setItem('elevva-demo-rifinha-pix',JSON.stringify(x))},PIX); await p.reload(); await p.waitForSelector('text=Escolha seus números');
  await p.click('button[aria-label="Número 03, disponível"]'); await p.fill('input[autocomplete=name]','Ana Souza'); await p.fill('input[type=tel]','11912345678'); await p.getByRole('button',{name:/Reservar/}).click(); await p.waitForSelector('text=Números reservados!'); await p.waitForTimeout(900);
  await p.getByRole('button',{name:'Já paguei'}).click(); await p.waitForSelector('text=Boa sorte na Rifinha');
  for (const espera of [100, 700, 1500]) {
    await p.waitForTimeout(espera); await p.evaluate(AXE);
    const v=await p.evaluate(async()=>(await axe.run(document,{runOnly:{type:'rule',values:['color-contrast']}})).violations.flatMap(v=>v.nodes.map(n=>({h:n.html.slice(0,150),m:(n.any[0]||{}).message?.slice(0,150)}))));
    for (const n of v) ok('contraste após +'+espera+'ms: '+n.h, false, n.m || '');
    ok('contraste após +'+espera+'ms sem violações', v.length === 0);
  }
 } finally { await br.close(); }
 console.log(R.map((r)=>r.join(' | ')).join('\n')); console.log('TOTAL', R.length, 'FALHAS', R.filter((r)=>r[0]==='FALHA').length)
})().catch((e)=>{ console.log('ERRO', e.message.split('\n')[0]); process.exit(1) });
