#!/usr/bin/env bash
# Roda todos os testes de navegador contra uma build de produção em modo demonstração (dados só no navegador).
# Uso: bash tests/e2e/rodar.sh                 (todos)
#      bash tests/e2e/rodar.sh relogio         (só os que têm "relogio" no nome)
#      bash tests/e2e/rodar.sh frete rifinha   (vários filtros: uma build só)
# Um arquivo conta como problema se tiver FALHA, ERRO, não imprimir a linha TOTAL ou sair com código de erro.
set -u
cd "$(dirname "$0")/../.."
PORT="${PORT:-5199}"
export BASE_URL="http://127.0.0.1:${PORT}"
export E2E_OUT="${E2E_OUT:-${TMPDIR:-/tmp}/elevva-e2e}"
mkdir -p "$E2E_OUT"
if ! node -e "require.resolve('playwright');require.resolve('axe-core/axe.min.js')" 2>/dev/null; then
  echo "Falta instalar as ferramentas de teste (sem mexer no package.json):  npm install --no-save playwright axe-core"; exit 2
fi
# o modo demonstração é o que roda sem as chaves do Convex (VITE_DEMO libera o build sem elas)
env VITE_DEMO=1 VITE_CONVEX_URL= VITE_CONVEX_SITE_URL= npx vite build --outDir "$E2E_OUT/dist" --emptyOutDir >/dev/null 2>&1 || { echo "A build falhou."; exit 2; }
npx vite preview --outDir "$E2E_OUT/dist" --port "$PORT" --host 127.0.0.1 >"$E2E_OUT/preview.log" 2>&1 &
PID=$!; trap 'kill $PID 2>/dev/null' EXIT
for i in $(seq 1 30); do curl -sf "$BASE_URL/" >/dev/null 2>&1 && break; sleep 1; done
total=0; falhas=0
arquivos=()
if [ $# -eq 0 ]; then arquivos=(tests/e2e/*.test.cjs)
else for a in "$@"; do for f in tests/e2e/*"$a"*.test.cjs; do [ -e "$f" ] && [[ " ${arquivos[*]} " != *" $f "* ]] && arquivos+=("$f"); done; done; fi
[ ${#arquivos[@]} -gt 0 ] || { echo "Nenhum teste com esse nome."; exit 2; }
for f in "${arquivos[@]}"; do
  nome=$(basename "$f" .test.cjs)
  timeout 170 node "$f" >"$E2E_OUT/$nome.out" 2>&1
  code=$?
  r=$(grep -h "^TOTAL" "$E2E_OUT/$nome.out" | tail -1)
  n=$(grep -c '^FALHA' "$E2E_OUT/$nome.out"); e=$(grep -c '^ERRO' "$E2E_OUT/$nome.out")
  printf "%-34s %s | %s falha(s) %s erro(s) | saída %s\n" "$nome" "${r:-SEM TOTAL (conta como problema)}" "$n" "$e" "$code"
  total=$((total+1))
  if [ -z "$r" ] || [ "$code" != 0 ] || [ "$n" != 0 ] || [ "$e" != 0 ]; then falhas=$((falhas+1)); fi
done
echo "---- $total arquivos, $falhas com problema. Saídas em $E2E_OUT"
[ "$falhas" = 0 ]
