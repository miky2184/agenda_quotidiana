import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // Aggiornamento su conferma: mai un ricaricamento improvviso mentre si scrive.
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/*.png', 'covers/*.jpg'],
      manifest: {
        id: '/',
        name: 'Agenda Quotidiana',
        short_name: 'Agenda',
        description: "La calma di un'agenda cartacea, con superpoteri digitali.",
        lang: 'it',
        dir: 'ltr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#EDE8DF',
        theme_color: '#EDE8DF',
        categories: ['productivity', 'lifestyle'],
        // Android/Chrome: l'app installata compare nel menu Condividi e apre Da leggere con il link.
        share_target: { action: '/links', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } },
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Guscio dell'app in precache: si apre anche senza rete. I dati vivono in IndexedDB (Dexie).
        globPatterns: ['**/*.{js,css,html,woff2,png,jpg,svg}'],
        globIgnores: ['**/*-cyrillic*', '**/*-greek*', '**/*-vietnamese*'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        // Gestori push/notificationclick dei promemoria (file statico in public/).
        importScripts: ['/push-sw.js'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    port: 5173,
    // In sviluppo le API girano su Fastify (porta 3000): stesso origin grazie al proxy.
    proxy: { '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false } },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rolldownOptions: {
      output: {
        // Vendor separati: cambiano di rado, restano in cache tra un rilascio e l'altro.
        codeSplitting: {
          groups: [
            { name: 'editor', test: /node_modules[\\/](@tiptap|prosemirror-|orderedmap|rope-sequence|w3c-keyname|linkifyjs)/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
});
