/**
 * 取数失败分类与错误码矩阵（任务 36）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AdapterError,
  ERROR_MATRIX,
  aggregateErrors,
  errorMatrixMarkdown,
  toUserMessage,
} from '../src/adapters/errors';

describe('错误码矩阵', () => {
  it('覆盖 17 类取数失败，每个错误码有分类 / 用户文案 / 下一步动作 / 可重试标记，且不会静默丢数据', () => {
    const codes = Object.keys(ERROR_MATRIX);
    expect(codes.length).toBeGreaterThanOrEqual(15);
    expect(codes).toEqual(
      expect.arrayContaining([
        'E_CONNECT_FAILED',
        'E_HTTP_401',
        'E_HTTP_403',
        'E_HTTP_STATUS',
        'E_FIELD_MISSING',
        'E_VERSION_MISMATCH',
        'E_DB_CONNECT',
        'E_DB_PERMISSION',
        'E_VIEW_MISSING',
        'E_COLUMN_RENAMED',
        'E_ENCODING_ERROR',
        'E_MISSING_COLUMN',
        'E_MULTI_HEADER',
        'E_MERGED_CELL',
        'E_DIRTY_ROW',
        'E_DIR_NOT_READY',
        'E_CONFIG_MISSING',
      ]),
    );
    for (const meta of Object.values(ERROR_MATRIX)) {
      expect(meta.title.length).toBeGreaterThan(0);
      expect(meta.message.length).toBeGreaterThan(0);
      expect(meta.action.length).toBeGreaterThan(0);
      expect(meta.silent_loss).toBe(false);
      expect(['http', 'db', 'file', 'config']).toContain(meta.category);
      expect(typeof meta.retryable).toBe('boolean');
    }
    expect(ERROR_MATRIX.E_HTTP_401.retryable).toBe(false);
    expect(ERROR_MATRIX.E_CONNECT_FAILED.retryable).toBe(true);
  });

  it('AdapterError 保留错误码 / 详情 / 建议动作', () => {
    const error = new AdapterError('E_HTTP_403', ['GET /api/v1/visit']);
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('E_HTTP_403');
    expect(error.detail).toEqual(['GET /api/v1/visit']);
    expect(error.meta.action).toContain('权限');
    expect(error.message).toContain('403');
  });

  it('toUserMessage 转成结构化错误：带 code / message（拼 detail）/ action / retryable', () => {
    const structured = toUserMessage('E_MISSING_COLUMN', ['charge_date']);
    expect(structured.code).toBe('E_MISSING_COLUMN');
    expect(structured.message).toContain('charge_date');
    expect(structured.message).toContain(ERROR_MATRIX.E_MISSING_COLUMN.message);
    expect(structured.action).toBe(ERROR_MATRIX.E_MISSING_COLUMN.action);
    expect(structured.retryable).toBe(false);
    // 未知错误码也给可读兜底
    const unknown = toUserMessage('E_SOMETHING_NEW');
    expect(unknown.code).toBe('E_SOMETHING_NEW');
    expect(unknown.action.length).toBeGreaterThan(0);
  });

  it('aggregateErrors 同类合并计数并保留详情，不刷屏', () => {
    const merged = aggregateErrors([
      { code: 'E_DIRTY_ROW', detail: '第 12 行' },
      { code: 'E_DIRTY_ROW', detail: '第 13 行' },
      { code: 'E_ENCODING_ERROR' },
    ]);
    expect(merged).toHaveLength(2);
    const dirty = merged.find((item) => item.code === 'E_DIRTY_ROW')!;
    expect(dirty.count).toBe(2);
    expect(dirty.detail).toEqual(['第 12 行', '第 13 行']);
    expect(dirty.action).toBe(ERROR_MATRIX.E_DIRTY_ROW.action);
  });

  it('errorMatrixMarkdown 生成覆盖全部错误码的 Markdown 表；docs/errors.md 与之同步', () => {
    const md = errorMatrixMarkdown();
    expect(md).toContain('| 错误码 |');
    for (const code of Object.keys(ERROR_MATRIX)) {
      expect(md).toContain(`\`${code}\``);
    }
    const rows = md.split('\n').filter((line) => line.startsWith('| `'));
    expect(rows).toHaveLength(Object.keys(ERROR_MATRIX).length);
    const docsPath = resolve(process.cwd(), 'docs', 'errors.md');
    if (existsSync(docsPath)) {
      expect(readFileSync(docsPath, 'utf-8').trim()).toBe(md.trim());
    }
  });
});
