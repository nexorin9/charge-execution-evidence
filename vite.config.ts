/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { previewApiPlugin } from './scripts/preview-plugin';

export default defineConfig({
  root: '.',
  base: './',
  plugins: [react(), previewApiPlugin()],
  resolve: {
    alias: {
      '@core': fileURLToPath(new URL('./src/core', import.meta.url)),
      '@adapters': fileURLToPath(new URL('./src/adapters', import.meta.url)),
      // Vite 5 尚未把 node:sqlite 列入内置模块：解析到运行时 require 的垫片（类型仍为真实 node:sqlite）
      'node:sqlite': fileURLToPath(new URL('./src/store/sqlite-shim.ts', import.meta.url)),
    },
  },
  build: {
    outDir: 'dist/renderer',
    emptyOutDir: true,
  },
  test: {
    root: '.',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    environment: 'node',
    reporters: ['default'],
    // Windows 下多 worker 并发写同一 SSR 临时模块会 EPERM：串行跑测试文件
    fileParallelism: false,
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
  },
});
