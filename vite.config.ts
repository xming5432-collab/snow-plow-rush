import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    port: 5173,
    strictPort: true,
    host: true,
    watch: {
      ignored: ['**/dist/**', '**/*.zip', '**/*.jpg', '**/*.png', '**/*.webp'],
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    emptyOutDir: true,
  },
});
