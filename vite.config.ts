import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { fileURLToPath, URL } from 'node:url'


export default defineConfig({
  // "@/..." aponta para src/ (padrão shadcn: @/components/ui, @/lib/utils)
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Duas páginas de entrada: loja (index.html) e painel (painel.html, com manifest do app "Elevva Painel")
  build: {
    rollupOptions: {
      input: { main: 'index.html', painel: 'painel.html' },
      output: {
        // bibliotecas em arquivos próprios: mudam pouco, ficam em cache entre um deploy e outro
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) return 'vendor-react'
          if (id.includes('framer-motion') || id.includes('motion-dom') || id.includes('motion-utils')) return 'vendor-motion'
        },
      },
    },
  },
  plugins: [{ name: 'framer-motion-sem-require', enforce: 'pre', transform(code: string, id: string) { if (!id.includes('framer-motion') || !code.includes('require("@emotion/is-prop-valid")')) return null; return { code: code.replace('require("@emotion/is-prop-valid").default', 'undefined'), map: null } } }, react(), tailwindcss(), VitePWA({
    strategies: 'injectManifest',
    srcDir: 'src',
    filename: 'sw.ts',
    registerType: 'autoUpdate',
    injectRegister: 'auto',
    devOptions: { enabled: true, type: 'module' },
    includeAssets: ['favicon.ico', 'apple-touch-icon-180x180.png', 'pwa-512x512.png'],
    manifest: {
      name: 'Elevva Pharma Shop',
      short_name: 'Elevva',
      description: 'Sua evolução começa com uma escolha.',
      lang: 'pt-BR',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'portrait',
      background_color: '#0b0410',
      theme_color: '#0b0410',
      icons: [
        { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
        { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
        { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    injectManifest: { globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'] },
  }), // A página do painel usa só o manifest do painel (o plugin PWA injeta o da loja em todo HTML)
  {
    name: 'painel-manifest-only',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (!ctx.filename.replace(/\\/g, '/').endsWith('/painel.html')) return html
        return html.replace(/<link rel="manifest" href="\/manifest\.webmanifest"\s*\/?>/g, '')
      },
    },
  }],
})
