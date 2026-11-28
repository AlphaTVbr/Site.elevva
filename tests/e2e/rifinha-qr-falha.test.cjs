// Teste de navegador (Playwright), modo demonstração. Veja tests/e2e/README.md.
const E2E_OUT = (process.env.E2E_OUT || require('os').tmpdir() + '/elevva-e2e') + '/'; require('fs').mkdirSync(E2E_OUT, { recursive: true })
const E2E_BASE = process.env.BASE_URL || 'http://127.0.0.1:5199'
const { chromium } = require('playwright'); const B=E2E_BASE;
const PIX={tipo:'telefone',chave:'+5511948187124',recebedor:'HELLEN NUNES',cidade:'BRASIL',banco:'Mercado Pago',contato_nome:'Eduardo',contato_whatsapp:'5511959138332'};
const R = []; const ok = (n, c, x = '') => R.push([c ? 'OK ' : 'FALHA', n, x])
;(async()=>{ const br=await chromium.launch();
 try {
  const novo=async()=>{ const ctx=await br.newContext({viewport:{width:390,height:900},serviceWorkers:'block'}); const p=await ctx.newPage(); await p.goto(B+'/rifinha'); await p.evaluate(x=>{localStorage.clear(); localStorage.setItem('elevva-demo-rifinha-pix',JSON.stringify(x))},PIX); await p.reload(); await p.waitForSelector('text=Escolha seus números'); return p; };
  const reservar=async(p)=>{ await p.click('button[aria-label="Número 05, disponível"]'); await p.fill('input[autocomplete=name]','Ana'); await p.fill('input[type=tel]','11912345678'); await p.getByRole('button',{name:/Reservar/}).click(); await p.waitForSelector('text=Números reservados!'); };
  // 1) descobrir qual arquivo o QR baixa
  const a=await novo(); const antes=new Set(); a.on('request',r=>{ if(/\/assets\/.*\.js/.test(r.url())) antes.add(r.url()); });
  await reservar(a); await a.waitForTimeout(500); const antesDoClique=new Set(antes);
  await a.click('summary:has-text("QR Code")'); await a.waitForSelector('img[alt="QR Code do Pix"]'); const novos=[...antes].filter(u=>!antesDoClique.has(u));
  console.log('INFO arquivos baixados só ao abrir o QR:', novos.map(u=>u.split('/').pop()).join(', ')||'(nenhum: já estava carregado)');
  ok('QR é carregado sob demanda (há arquivo baixado só ao abrir)', novos.length > 0);
  // 2) bloquear esse arquivo e ver o aviso
  if(novos.length){
    const b=await novo(); await b.route(novos[0],r=>r.abort()); await reservar(b); await b.click('summary:has-text("QR Code")');
    const aviso=await b.waitForSelector('text=Não foi possível gerar o QR Code',{timeout:6000}).then(()=>true).catch(()=>false);
    ok('QR que não carrega mostra aviso', aviso);
    ok('botão "Copiar código Pix" continua disponível quando o QR falha', (await b.getByRole('button',{name:'Copiar código Pix'}).count())===1);
  }
 } finally { await br.close(); }
 console.log(R.map((r)=>r.join(' | ')).join('\n')); console.log('TOTAL', R.length, 'FALHAS', R.filter((r)=>r[0]==='FALHA').length)
})().catch((e)=>{ console.log('ERRO', e.message.split('\n')[0]); process.exit(1) });
