// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs=require('fs'); const AXE=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const R = []; const ok = (n, c, x = '') => R.push([c ? 'OK ' : 'FALHA', n, x])
;(async()=>{ const br=await chromium.launch(); const p=await (await br.newContext({viewport:{width:390,height:900}})).newPage();
 try {
  await p.goto(`${E2E_BASE}/rifinha`); await p.waitForSelector('text=Escolha seus números'); await p.waitForTimeout(800); await p.evaluate(AXE);
  const r=await p.evaluate(async()=>await axe.run(document,{runOnly:{type:'rule',values:['color-contrast']}}));
  for(const v of r.violations) for(const n of v.nodes) ok('contraste (rifinha, 390px): '+n.html.slice(0,140), false, (n.any[0]||{}).message||'');
  ok('contraste (rifinha, 390px) sem violações', r.violations.length === 0);
 } finally { await br.close(); }
 console.log(R.map((r)=>r.join(' | ')).join('\n')); console.log('TOTAL', R.length, 'FALHAS', R.filter((r)=>r[0]==='FALHA').length)
})().catch((e)=>{ console.log('ERRO', e.message.split('\n')[0]); process.exit(1) });
