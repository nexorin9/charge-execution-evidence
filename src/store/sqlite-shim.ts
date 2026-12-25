/**
 * node:sqlite 的测试 / 构建解析垫片：
 * Vite 5 的内置模块清单尚未收录 `node:sqlite`，直接写 `import 'node:sqlite'` 会在 Vitest 里
 * 被误当作 npm 包解析（Failed to load url sqlite）。这里用运行时 require 取 Node 22 内置模块，
 * 类型仍指向真实 `node:sqlite`，业务代码与类型检查不受影响。
 */
import { createRequire } from 'node:module';
import type * as Sqlite from 'node:sqlite';

const require = createRequire(import.meta.url);
const mod = require('node:sqlite') as typeof Sqlite;

export const DatabaseSync = mod.DatabaseSync;
export type DatabaseSync = Sqlite.DatabaseSync;
