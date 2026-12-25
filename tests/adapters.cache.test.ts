/**
 * 取数缓存与并发聚合（任务 37）。
 */
import { describe, expect, it } from 'vitest';
import { SourcePromiseCache, type Loader } from '../src/adapters/cache';

describe('主键缓存', () => {
  it('同键并发 / 先后请求只调用一次加载器，返回同一结果', async () => {
    let calls = 0;
    const cache = new SourcePromiseCache<string>(() => async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 5));
      return `value-${calls}`;
    });
    const key = SourcePromiseCache.key('http-api/nhis', 'B1', 'CL-1');
    const [a, b] = await Promise.all([cache.get(key), cache.get(key)]);
    const c = await cache.get(key);
    expect(calls).toBe(1);
    expect(a).toBe('value-1');
    expect(b).toBe('value-1');
    expect(c).toBe('value-1');
    expect(cache.size()).toBe(1);
  });

  it('键包含来源形态：三形态同批次同费用行互不污染，跨形态缓存条目数不重叠', async () => {
    const seen: string[] = [];
    const cache = new SourcePromiseCache<string>((key) => async () => {
      seen.push(key);
      return `from:${key.split('|')[0]}`;
    });
    const origins = ['file-drop', 'http-api/nhis', 'db-view/oracle'];
    const keys = origins.map((origin) => SourcePromiseCache.key(origin, 'B1', 'CL-1'));
    const { values, errors } = await cache.getMany(keys);
    expect(errors.size).toBe(0);
    expect(values.get(keys[0])).toBe('from:file-drop');
    expect(values.get(keys[1])).toBe('from:http-api/nhis');
    expect(values.get(keys[2])).toBe('from:db-view/oracle');
    expect(cache.entriesByOrigin()).toEqual({ 'file-drop': 1, 'http-api/nhis': 1, 'db-view/oracle': 1 });
    // 查询参数不同也分键
    const withQuery = SourcePromiseCache.key('file-drop', 'B1', 'CL-1', 'visit=V1');
    await cache.get(withQuery);
    expect(cache.size()).toBe(4);
  });

  it('单键失败不拖累其他键；失败键不缓存，重试可成功并记失败次数', async () => {
    let attempt = 0;
    const loader: (key: string) => Loader<string> = (key) => async () => {
      if (key.includes('BAD') && attempt++ === 0) throw new Error('boom');
      return `ok:${key.split('|')[2]}`;
    };
    const cache = new SourcePromiseCache<string>(loader);
    const good = SourcePromiseCache.key('file-drop', 'B1', 'GOOD');
    const bad = SourcePromiseCache.key('file-drop', 'B1', 'BAD');
    const first = await cache.getMany([good, bad]);
    expect(first.values.get(good)).toBe('ok:GOOD');
    expect(first.errors.get(bad)?.message).toBe('boom');
    expect(cache.failureCount(bad)).toBe(1);
    expect(cache.size()).toBe(1); // 失败键未留在缓存

    const retry = await cache.get(bad);
    expect(retry).toBe('ok:BAD');
    expect(cache.failureCount(bad)).toBe(1);
    expect(cache.size()).toBe(2);
  });
});

describe('批次重投失效', () => {
  it('invalidateBatch 只清该批次全部来源形态的键，其他批次保留', async () => {
    const cache = new SourcePromiseCache<number>(() => async () => 1);
    await cache.get(SourcePromiseCache.key('file-drop', 'B1', 'L1'));
    await cache.get(SourcePromiseCache.key('http-api/nhis', 'B1', 'L1'));
    await cache.get(SourcePromiseCache.key('file-drop', 'B2', 'L1'));
    expect(cache.size()).toBe(3);
    const removed = cache.invalidateBatch('B1');
    expect(removed).toBe(2);
    expect(cache.size()).toBe(1);
    expect(cache.entriesByOrigin()).toEqual({ 'file-drop': 1 });
    cache.clear();
    expect(cache.size()).toBe(0);
  });
});
