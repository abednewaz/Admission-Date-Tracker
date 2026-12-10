import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: 'auto',
      includeAssets: [
        'favicon.ico',
        'favicon.png',
        'favicon.svg',
        'apple-touch-icon.png',
        'icon.svg',
        'icon-light.svg',
        'icon-192.png',
        'icon-512.png',
        'Abed_Newaz_Profile.png',
      ],
      manifest: {
        id: '/',
        name: 'Admission Tracker',
        short_name: 'Admission Tracker',
        description:
          'Track Bangladesh undergraduate admission dates, exam schedules, deadlines, requirements and notices.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#08090d',
        theme_color: '#0d1220',
        orientation: 'portrait-primary',
        lang: 'en',
        categories: ['education', 'productivity'],
        icons: [
          {
            src: '/icon-192.png?v=8',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icon-512.png?v=8',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
        ],
      },
      devOptions: {
        enabled: true,
        type: 'module',
      },
    }),
  ],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            {
              name: 'icons-vendor',
              test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
            },
          ],
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    hmr: false,
  },
});
