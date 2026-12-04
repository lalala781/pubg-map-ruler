import { defineConfig } from 'vite';

export default defineConfig({
  // 相对路径：GitHub Pages 放在 /<repo>/ 下也能直接用
  base: './',
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
});
