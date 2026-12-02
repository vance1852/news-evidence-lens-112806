// 来源登记处：来源身份、站点、出处类型、时间窗、同一原件关系（same-as）。
// 不同记者站的同号材料只有登记为同一原件才可共享证据。

import { LEVELS } from './levels.mjs';

function parseWindow(spec) {
  // 形式 start..end（ISO 或自由时间标记，按字典序比较，演练数据足够）。
  const match = /^([^.]+)\.\.([^.]+)$/.exec(spec);
  if (!match) {
    const err = new Error(`时间窗形式应为 start..end：${spec}`);
    err.code = 'BAD_WINDOW';
    throw err;
  }
  return { start: match[1], end: match[2] };
}

function windowContains(win, point) {
  return win.start <= point && point <= win.end;
}

export class Registry {
  constructor() {
    this.sources = new Map();
    this.originals = new Map(); // 来源 id -> 同一原件 id
  }

  static fromScenario(scenario) {
    const registry = new Registry();
    for (const item of scenario.src ?? []) {
      registry.register({
        id: item.id,
        site: item.site,
        status: item.kind,
        ref: item.ref,
        windows: item.window ? [item.window] : [],
      });
    }
    return registry;
  }

  register({ id, site, status, ref, windows = [] }) {
    if (this.sources.has(id)) {
      const existing = this.sources.get(id);
      // 同号材料：站点不同又未登记 same-as 时，不允许共享身份。
      if (existing.site !== site) {
        const err = new Error(`来源 ${id} 已登记为站点 ${existing.site}，新登记站点 ${site}；跨站同号材料须先以 same-as 登记为同一原件`);
        err.code = 'SITE_CONFLICT';
        err.id = id;
        throw err;
      }
      // 同站重复声明：登记附加时间窗，状态/转述关系保持一致。
      if (existing.status !== status || existing.ref !== ref) {
        const err = new Error(`来源 ${id} 重复登记且出处类型或转述关系不一致`);
        err.code = 'DUP_SOURCE_CONFLICT';
        err.id = id;
        throw err;
      }
      for (const win of windows) existing.windows.push(parseWindow(win));
      return existing;
    }
    const source = {
      id, site, status, ref: ref ?? null,
      windows: windows.map(parseWindow),
      original: id, // 默认各自为原件；same-as 可改挂
    };
    this.sources.set(id, source);
    this.originals.set(id, id);
    return source;
  }

  linkSameOriginal(id, originalId) {
    if (!this.sources.has(id)) {
      const err = new Error(`same-as 来源 ${id} 尚未登记`);
      err.code = 'UNKNOWN_SOURCE';
      err.id = id;
      throw err;
    }
    if (!this.sources.has(originalId)) {
      const err = new Error(`same-as 指向的原件 ${originalId} 尚未登记`);
      err.code = 'UNKNOWN_SOURCE';
      err.id = originalId;
      throw err;
    }
    // 统一挂到原件根，避免链式 same-as 造成多套原件。
    const root = this.originals.get(originalId);
    this.originals.set(id, root);
    this.sources.get(id).original = root;
  }

  has(id) { return this.sources.has(id); }
  get(id) { return this.sources.get(id); }

  sameOriginal(a, b) {
    return this.originals.get(a) === this.originals.get(b);
  }

  // 某时间点是否落在来源登记的任一窗口内；无窗口声明视为时间不限。
  covers(id, point) {
    const source = this.sources.get(id);
    if (!source) return false;
    if (source.windows.length === 0) return true;
    return source.windows.some((win) => windowContains(win, point));
  }

  revise(id, status) {
    const source = this.sources.get(id);
    if (!source) {
      const err = new Error(`修订来源 ${id} 尚未登记`);
      err.code = 'UNKNOWN_SOURCE';
      err.id = id;
      throw err;
    }
    const before = source.status;
    source.status = status;
    return { id, before, after: status };
  }

  // 有效证据级别：沿转述关系上溯到原始出处。
  // 环形转述且环内没有原始出处（observed）、或悬空链，都判 pending 并返回诊断信息。
  effectiveLevel(id, trail = []) {
    const source = this.sources.get(id);
    if (!source) {
      return { rank: LEVELS.pending, reason: 'dangling', missing: id, trail };
    }
    if (trail.includes(id)) {
      const cycle = [...trail.slice(trail.indexOf(id)), id];
      const hasObservedRoot = cycle.some((node) => this.sources.get(node)?.status === 'observed');
      if (hasObservedRoot) {
        return { rank: LEVELS.observed, reason: 'cycle-with-root', cycle, trail };
      }
      return { rank: LEVELS.pending, reason: 'cycle-no-root', cycle, trail };
    }
    const nextTrail = [...trail, id];
    if (source.status === 'observed') return { rank: LEVELS.observed, reason: 'observed', trail: nextTrail };
    if (source.status === 'pending') {
      // 待核补充本身可以上溯，但其上若没有原始出处，仍只能停在 pending。
      if (!source.ref) return { rank: LEVELS.pending, reason: 'pending-no-ref', trail: nextTrail };
      const upstream = this.effectiveLevel(source.ref, nextTrail);
      return { rank: Math.min(LEVELS.pending, upstream.rank), reason: upstream.reason, trail: upstream.trail, cycle: upstream.cycle };
    }
    // quoted：登记的是“经确认的转述”这一证据级别本身；
    // 只有转述链悬空（指向未登记来源）才降为 pending，无 ref 时保留 quoted 并告警由编译器处理。
    if (!source.ref) return { rank: LEVELS.quoted, reason: 'quoted-no-ref', trail: nextTrail };
    const upstream = this.effectiveLevel(source.ref, nextTrail);
    if (upstream.reason === 'dangling') {
      return { rank: LEVELS.pending, reason: 'dangling', missing: upstream.missing, trail: upstream.trail };
    }
    return { rank: Math.min(LEVELS.quoted, upstream.rank), reason: upstream.reason, trail: upstream.trail, cycle: upstream.cycle };
  }

  // 出处链（用于回执留痕），遇环即停。
  provenanceChain(id) {
    const chain = [];
    let current = id;
    const seen = new Set();
    while (current) {
      if (seen.has(current)) { chain.push({ id: current, cycle: true }); break; }
      seen.add(current);
      const source = this.sources.get(current);
      if (!source) { chain.push({ id: current, missing: true }); break; }
      chain.push({ id: current, site: source.site, status: source.status, original: source.original });
      current = source.ref;
    }
    return chain;
  }
}

export { parseWindow, windowContains };
