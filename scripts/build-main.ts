/**
 * 桌面壳构建（任务 54）：用 esbuild 把 Electron 主进程与预加载脚本打成 CJS：
 *   src/main/index.ts   → dist/main/index.js   （external: electron）
 *   src/main/preload.ts → dist/main/preload.cjs（external: electron）
 * 渲染进程由 vite build 产出到 dist/renderer/。
 *
 * 用法：npm run build:main（或 npm run build 全量）
 */
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export interface BuildMainResult {
  outputs: Array<{ file: string; bytes: number }>;
}

export async function buildMain(root = process.cwd()): Promise<BuildMainResult> {
  const base = resolve(root);
  const outDir = join(base, 'dist', 'main');
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const common = {
    bundle: true,
    platform: 'node' as const,
    format: 'cjs' as const,
    target: 'node18',
    external: ['electron'],
    logLevel: 'silent' as const,
    sourcemap: false,
  };
  await build({
    ...common,
    entryPoints: [join(base, 'src', 'main', 'index.ts')],
    outfile: join(outDir, 'index.js'),
  });
  await build({
    ...common,
    entryPoints: [join(base, 'src', 'main', 'preload.ts')],
    outfile: join(outDir, 'preload.cjs'),
  });
  const outputs = ['index.js', 'preload.cjs'].map((name) => {
    const file = join(outDir, name);
    return { file: `dist/main/${name}`, bytes: statSync(file).size };
  });
  return { outputs };
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  buildMain(process.cwd())
    .then((result) => {
      console.log('桌面壳构建完成（esbuild → CJS，external: electron）：');
      for (const item of result.outputs) console.log(`  · ${item.file}（${item.bytes} bytes）`);
    })
    .catch((error) => {
      console.error(`build:main 失败：${String((error as Error)?.message ?? error)}`);
      process.exitCode = 1;
    });
}
