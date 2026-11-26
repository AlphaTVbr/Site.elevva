import { defineConfig } from 'vitest/config'

// Testes do backend (Convex) e do Worker. Rodam em memória (convex-test), sem tocar em dev nem em produção: `npm test`.
export default defineConfig({
  test: {
    environment: 'edge-runtime',
    server: { deps: { inline: ['convex-test'] } },
    include: ['tests/backend/**/*.test.ts'],
    setupFiles: ['tests/backend/setup.ts'],
  },
})
