import { normalizarChave, chaveValida } from '../../src/features/rifinha/pix'
let f=0; const eq=(n:string,a:any,b:any)=>{ const ok=Object.is(a,b); if(!ok)f++; console.log(ok?'OK ':'FALHA',n,JSON.stringify(a),ok?'':'esperado '+JSON.stringify(b)) }
const v=(t:string,x:string)=>chaveValida(t,normalizarChave(t,x))
eq('CNPJ numérico 11.222.333/0001-81',v('cnpj','11.222.333/0001-81'),true); eq('CNPJ alfanumérico 12.ABC.345/01DE-35',v('cnpj','12.ABC.345/01DE-35'),true); eq('CNPJ minúsculo vira maiúsculo',normalizarChave('cnpj','12.abc.345/01de-35'),'12ABC34501DE35'); eq('CNPJ curto recusado',v('cnpj','12.345.678/0001'),false); eq('CNPJ com letra no dígito verificador recusado',v('cnpj','12.ABC.345/01DE-3X'),false)
eq('celular 11 dígitos',v('telefone','(11) 94818-7124'),true); eq('fixo 10 dígitos recusado',v('telefone','(11) 3333-4444'),false); eq('CPF',v('cpf','123.456.789-09'),true); eq('CPF com letra recusado',v('cpf','123.456.78A-09'),false); eq('e-mail',v('email','Loja@Elevva.com'),true); eq('aleatória',v('aleatoria','123e4567-e89b-12d3-a456-426614174000'),true)
console.log(f?'FALHAS '+f:'TUDO OK'); process.exit(f?1:0)
