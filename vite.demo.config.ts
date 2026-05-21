import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Standalone single-file build for the particle demo.
// Output: dist-demo/demo.html (fully self-contained, no external assets).
export default defineConfig({
  base: './',
  assetsInclude: ['**/*.wgsl'],
  plugins: [viteSingleFile()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    outDir: 'dist-demo',
    rollupOptions: {
      input: fileURLToPath(new URL('./demo.html', import.meta.url)),
    },
  },
});
