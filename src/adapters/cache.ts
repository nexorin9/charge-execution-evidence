/**
 * 取数缓存与并发聚合（任务 37）：
 * 改写源产品 retrieveStudyMetadata.js 的 StudyMetaDataPromises 主键缓存（键含来源形态，
 * 避免三形态互相污染）与 retrieveMetadataFiltered.js 的并发聚合（单键失败不影响其他键）。
 * 批次重新投递后对应键失效。
 */
export type Loader<T> = () => Promise<T>;

interface CacheEntry<T> {
  promise: Promise<T>;
  settled: boolean;
}

export class SourcePromiseCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly failures = new Map<string, number>();

  constructor(private readonly loaderFor: (key: string) => Loader<T>) {}

  /** 键 = 来源形态｜batch_no｜charge_line_id｜查询参数 */
  static key(origin: string, batchNo: string, chargeLineId: string, query = ''): string {
    return `${origin}|${batchNo}|${chargeLineId}|${query}`;
  }

  /** 同键只取一次（in-flight 合并）；失败后缓存删除以便重试 */
  get(key: string): Promise<T> {
    const existing = this.entries.get(key);
    if (existing) return existing.promise;
    const promise = this.loaderFor(key)().then(
      (value) => {
        const entry = this.entries.get(key);
        if (entry) entry.settled = true;
        return value;
      },
      (error) => {
        this.entries.delete(key);
        this.failures.set(key, (this.failures.get(key) ?? 0) + 1);
        throw error;
      },
    );
    this.entries.set(key, { promise, settled: false });
    return promise;
  }

  /** 批量并发取数：失败的单键不影响其他键，结果按 allSettled 分别归类 */
  async getMany(keys: string[]): Promise<{ values: Map<string, T>; errors: Map<string, Error> }> {
    const unique = [...new Set(keys)];
    const settled = await Promise.allSettled(unique.map((key) => this.get(key)));
    const values = new Map<string, T>();
    const errors = new Map<string, Error>();
    settled.forEach((result, index) => {
      const key = unique[index];
      if (result.status === 'fulfilled') values.set(key, result.value);
      else errors.set(key, result.reason instanceof Error ? result.reason : new Error(String(result.reason)));
    });
    return { values, errors };
  }

  /** 批次重新投递：失效该批次全部键（跨来源形态） */
  invalidateBatch(batchNo: string): number {
    let removed = 0;
    for (const key of [...this.entries.keys()]) {
      const parts = key.split('|');
      if (parts[1] === batchNo) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  /** 当前缓存条目（按来源形态隔离观测） */
  entriesByOrigin(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const key of this.entries.keys()) {
      const origin = key.split('|')[0];
      counts[origin] = (counts[origin] ?? 0) + 1;
    }
    return counts;
  }

  size(): number {
    return this.entries.size;
  }

  failureCount(key: string): number {
    return this.failures.get(key) ?? 0;
  }

  clear(): void {
    this.entries.clear();
  }
}
