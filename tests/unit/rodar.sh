#!/usr/bin/env bash
# Testes de unidade das funções puras (valores em reais, telefone do WhatsApp, chaves Pix). Usa o esbuild que já vem com o Vite.
set -u
cd "$(dirname "$0")/../.."
out="${TMPDIR:-/tmp}/elevva-unit"; mkdir -p "$out"; rc=0
for f in tests/unit/*.test.ts; do
  n=$(basename "$f" .test.ts)
  npx esbuild "$f" --bundle --platform=node --outfile="$out/$n.cjs" --log-level=error && node "$out/$n.cjs" > "$out/$n.out" 2>&1
  r=$?; echo "$n: $(tail -1 "$out/$n.out")"; [ $r = 0 ] || { rc=1; grep '^FALHA' "$out/$n.out"; }
done
exit $rc
