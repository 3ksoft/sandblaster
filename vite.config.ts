import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueJsx from '@vitejs/plugin-vue-jsx'
import vueDevTools from 'vite-plugin-vue-devtools'
import { apiPlugin } from './src/viteApiPlugin'
import ui from '@nuxt/ui/vite' 
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    port: 3000,
    open: true,
  },
  base: mode === 'production' ? '/pajonk/' : '/',
  assetsInclude: ['**/*.wgsl'],
  plugins: [
    apiPlugin,
    vue(),
    vueJsx(),
    // vueDevTools(),
    ui(),
    tailwindcss(),

  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    },
  },
  ui: {
    colors: {
      primary: 'cyan'
    }
  }
}))