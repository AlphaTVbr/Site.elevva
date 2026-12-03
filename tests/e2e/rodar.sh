#!/usr/bin/env bash
# Roda todos os testes de navegador contra uma build de produção em modo demonstração (dados só no navegador).
# Uso: bash tests/e2e/rodar.sh                 (todos)
#      bash tests/e2e/rodar.sh relogio         (só os que têm "relogio" no nome)
#      bash tests/e2e/rodar.sh frete rifinha   (vários filtros: uma build só)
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
# E2E_REPETIR=1 (usado no GitHub): teste que falhar roda mais uma vez; só conta como problema se falhar de novo.
# Assim lentidão momentânea da máquina não vira alarme falso, e um bug de verdade (falha sempre) continua aparecendo.
resumo="$E2E_OUT/resumo.md"; : >"$resumo"; instaveis=0
roda() { timeout 170 node "$1" >"$2" 2>&1; }
conta() { n=$(grep -c '^FALHA' "$1"); e=$(grep -c '^ERRO' "$1"); [ "$n" = 0 ] && [ "$e" = 0 ]; }
for f in "${arquivos[@]}"; do
  nome=$(basename "$f" .test.cjs); out="$E2E_OUT/$nome.out"
  roda "$f" "$out"; nota=""
  if ! conta "$out" && [ "${E2E_REPETIR:-0}" = 1 ]; then
    cp "$out" "$E2E_OUT/$nome.1a-tentativa.out"; roda "$f" "$out"
    if conta "$out"; then nota=" (passou na 2ª tentativa: instável)"; instaveis=$((instaveis+1))
      { echo "### ⚠️ $nome: falhou na 1ª tentativa e passou na 2ª"; echo '```'; grep -h '^FALHA\|^ERRO' "$E2E_OUT/$nome.1a-tentativa.out" | cut -c1-300; echo '```'; } >>"$resumo"; fi
  fi
  r=$(grep -h "^TOTAL" "$out" | tail -1); n=$(grep -c '^FALHA' "$out"); e=$(grep -c '^ERRO' "$out")
  printf "%-34s %s | %s falha(s) %s erro(s)%s\n" "$nome" "${r:-sem total}" "$n" "$e" "$nota"; total=$((total+1))
  if [ "$n" != 0 ] || [ "$e" != 0 ]; then falhas=$((falhas+1))
    { echo "### ❌ $nome"; echo '```'; grep -h '^FALHA\|^ERRO' "$out" | cut -c1-300; echo '```'; } >>"$resumo"; fi
done
echo "---- $total arquivos, $falhas com problema${instaveis:+, $instaveis instável(is)}. Saídas em $E2E_OUT"
# no GitHub, o resumo aparece na própria página da execução (sem precisar abrir os registros)
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  { echo "## Testes no navegador: $total arquivos, $falhas com problema, $instaveis instável(is)"; [ -s "$resumo" ] && cat "$resumo" || echo "Tudo certo ✅"; } >>"$GITHUB_STEP_SUMMARY"
fi
[ "$falhas" = 0 ]
