// 只追加的发布回执账本（JSONL）。每一条都是当时出处的完整快照，
// 后续修订只追加新回执，绝不改写历史，从而可以查每条已发稿当时的出处。

import {appendFile, mkdir, readFile, access} from 'node:fs/promises';
import {dirname} from 'node:path';

export class Ledger {
  constructor(file) {
    this.file = file;
    this.entries = [];
  }

  static async open(file) {
    const ledger = new Ledger(file);
    try {
      const text = await readFile(file, 'utf8');
      ledger.entries = text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    return ledger;
  }

  async append(entry) {
    const record = { seq: this.entries.length + 1, at: new Date().toISOString(), ...entry };
    await mkdir(dirname(this.file), { recursive: true });
    await appendFile(this.file, JSON.stringify(record) + '\n');
    this.entries.push(record);
    return record;
  }

  all() { return [...this.entries]; }

  // 某端某稿件的最新状态。
  latest(bundleId, platform) {
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      const entry = this.entries[i];
      if (entry.bundle === bundleId && entry.platform === platform) return entry;
    }
    return null;
  }

  // 查一条已发稿当时的出处：按稿件与端返回完整回执时间线。
  history(bundleId, platform) {
    return this.entries.filter((e) => e.bundle === bundleId && (!platform || e.platform === platform));
  }

  async exists() {
    try { await access(this.file); return true; } catch { return false; }
  }
}
