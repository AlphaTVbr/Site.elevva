// Testes do servidor da versão 2 (Convex), rodando sem conta: convex-test simula o banco em memória.
import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: { include: ['convex/**/*.test.ts'], environment: 'edge-runtime', server: { deps: { inline: ['convex-test'] } } },
})
