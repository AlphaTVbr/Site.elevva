// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const fs=require('fs'); const AXE=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
(async()=>{ const br=await chromium.launch(); const p=await (await br.newContext({viewport:{width:390,height:900}})).newPage();
 await p.goto('${E2E_BASE}/rifinha'); await p.waitForSelector('text=Escolha seus números'); await p.waitForTimeout(800); await p.evaluate(AXE);
 const r=await p.evaluate(async()=>await axe.run(document,{runOnly:{type:'rule',values:['color-contrast']}}));
 for(const v of r.violations) for(const n of v.nodes) console.log(n.html.slice(0,140), '\n ->', n.any[0].message); await br.close();})();
