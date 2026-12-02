// 编译器：在登记处之上对稿件 AST 做出处类型检查，产出可发布的编译模型与诊断。
// 诊断分两级：error 阻断发布；warn 保留但必须随回执留痕。

import { LEVELS, joinLevels, levelName, qualifier } from './levels.mjs';
import { Registry } from './registry.mjs';

function diagnostic(severity, code, message, extra = {}) {
  return { severity, code, message, ...extra };
}

export function compileProgram(ast, scenario) {
  const registry = Registry.fromScenario(scenario);
  const targets = new Map(Object.entries(scenario.targets ?? {}));
  const segments = new Map();
  const bundles = new Map();
  const groups = new Map();
  const diagnostics = [];
  const events = []; // revise / platform 等运行期声明，交给发布阶段执行

  const add = (d) => diagnostics.push(d);

  // 先处理来源与同一原件登记，保证后续引用可查。
  for (const stmt of ast.statements) {
    if (stmt.kind === 'source') {
      try {
        registry.register({ id: stmt.id, site: stmt.site, status: stmt.status, ref: stmt.ref, windows: stmt.windows });
      } catch (err) {
        add(diagnostic('error', err.code, err.message, { line: stmt.line }));
      }
    } else if (stmt.kind === 'sameAs') {
      try {
        registry.linkSameOriginal(stmt.id, stmt.original);
      } catch (err) {
        add(diagnostic('error', err.code, err.message, { line: stmt.line }));
      }
    } else if (stmt.kind === 'revise' || stmt.kind === 'platform') {
      events.push(stmt);
    }
  }

  function resolveAlias(segment, name) {
    const local = segment.aliases.find((alias) => alias.alias === name);
    if (local) return local;
    return null;
  }

  function resolveSourceId(segment, name) {
    const alias = resolveAlias(segment, name);
    return alias ? alias.ref : name;
  }

  function checkSegment(segment) {
    const out = {
      id: segment.id,
      line: segment.line,
      requires: [...segment.requires],
      corroborate: [...segment.corroborate],
      quotes: [],
      effectiveLevel: LEVELS.pending,
      qualifier: qualifier(LEVELS.pending),
      evidence: [],
      escalated: false,
      independent: false,
      text: segment.text,
    };

    // 块内语句：别名、引注、正文。
    for (const inner of segment.body ?? []) {
      if (inner.kind === 'alias') {
        if (!registry.has(inner.ref)) {
          add(diagnostic('error', 'UNKNOWN_SOURCE', `别名 ${inner.alias} 指向未登记来源 ${inner.ref}`, { line: inner.line, segment: segment.id }));
        }
        if (inner.window && !registry.covers(inner.ref, inner.window)) {
          add(diagnostic('error', 'WINDOW_MISS', `别名 ${inner.alias} 的时间点 ${inner.window} 落在来源 ${inner.ref} 登记窗口之外`, { line: inner.line, segment: segment.id }));
        }
        segment.aliases = segment.aliases ?? [];
        segment.aliases.push(inner);
      } else if (inner.kind === 'quote') {
        const resolved = resolveSourceId(segment, inner.ref);
        if (!registry.has(resolved)) {
          add(diagnostic('error', 'UNKNOWN_SOURCE', `引注 ${inner.ref} 指向未登记来源`, { line: inner.line, segment: segment.id }));
          continue;
        }
        const level = registry.effectiveLevel(resolved);
        if (level.reason === 'cycle-no-root') {
          add(diagnostic('error', 'CIRCULAR_NO_ROOT', `引注 ${resolved} 陷入无原始出处的环形转述：${level.cycle.join(' -> ')}，不得互证`, { line: inner.line, segment: segment.id, cycle: level.cycle }));
        } else if (level.reason === 'dangling') {
          add(diagnostic('error', 'DANGLING_REF', `引注 ${resolved} 的转述链指向未登记来源 ${level.missing}，原始出处缺失`, { line: inner.line, segment: segment.id }));
        } else if (level.reason === 'quoted-no-ref' || level.reason === 'pending-no-ref') {
          add(diagnostic('warn', 'NO_UPSTREAM', `引注 ${resolved} 登记为转述/待核但没有上游出处，按待核实处理`, { line: inner.line, segment: segment.id }));
        }
        out.quotes.push({
          ref: resolved,
          as: inner.as ?? null,
          note: inner.note ?? null,
          rank: level.rank,
          reason: level.reason,
          chain: registry.provenanceChain(resolved),
        });
      } else if (inner.kind === 'note') {
        out.text = inner.text;
      }
    }

    // requires 列表同样要可解析、可查级别。
    const requirementIds = [...new Set(segment.requires.map((name) => resolveSourceId(segment, name)))];
    for (const id of requirementIds) {
      if (!registry.has(id)) {
        add(diagnostic('error', 'UNKNOWN_SOURCE', `段落 ${segment.id} 依赖未登记来源 ${id}`, { line: segment.line, segment: segment.id }));
        continue;
      }
      const level = registry.effectiveLevel(id);
      if (level.reason === 'cycle-no-root') {
        add(diagnostic('error', 'CIRCULAR_NO_ROOT', `段落 ${segment.id} 依赖的 ${id} 处于无原始出处的环形转述：${level.cycle.join(' -> ')}`, { line: segment.line, segment: segment.id, cycle: level.cycle }));
      } else if (level.reason === 'dangling') {
        add(diagnostic('error', 'DANGLING_REF', `段落 ${segment.id} 依赖的 ${id} 上游缺失 ${level.missing}`, { line: segment.line, segment: segment.id }));
      }
      out.evidence.push({ id, rank: level.rank, reason: level.reason, chain: registry.provenanceChain(id) });
    }

    // 成组引用（段内嵌套 group）：成员须与主来源同一原件。
    for (const inner of segment.body ?? []) {
      if (inner.kind === 'group') checkGroup(inner);
    }

    // 段落有效级别 = 全部证据中的最弱级别，绝不取最强者。
    const baseRanks = [...out.evidence.map((e) => e.rank), ...out.quotes.map((q) => q.rank)];
    out.effectiveLevel = joinLevels(baseRanks);
    out.qualifier = qualifier(out.effectiveLevel);

    // 补证：任何比原证据更强的标注都要有明确补证，且补证本身要达到所声称级别。
    if (segment.corroborate.length) {
      const corrobIds = segment.corroborate.map((name) => resolveSourceId(segment, name));
      for (const id of corrobIds) {
        if (!registry.has(id)) {
          add(diagnostic('error', 'UNKNOWN_SOURCE', `补证来源 ${id} 未登记`, { line: segment.line, segment: segment.id }));
          continue;
        }
        const level = registry.effectiveLevel(id);
        out.evidence.push({ id, rank: level.rank, reason: level.reason, corroboration: true, chain: registry.provenanceChain(id) });
      }
      const available = corrobIds.filter((id) => registry.has(id));
      if (available.length) {
        const bestCorroboration = joinLevels(available.map((id) => registry.effectiveLevel(id).rank));
        if (bestCorroboration > out.effectiveLevel) {
          out.effectiveLevel = bestCorroboration;
          out.qualifier = qualifier(bestCorroboration);
          out.escalated = true;
        } else {
          add(diagnostic('warn', 'WEAK_CORROBORATION', `段落 ${segment.id} 的补证未强于原证据，维持限定说法 ${out.qualifier}`, { line: segment.line, segment: segment.id }));
        }
      }
    }

    // 使用范围扩大：把“据另一站转述”显示成“本记者现场观察”。
    // 仅当段落靠明确补证抬高了级别时允许；否则任何弱于最终标注的证据都构成扩大使用。
    if (!out.escalated) {
      for (const ev of out.evidence) {
        if (ev.rank < out.effectiveLevel) {
          add(diagnostic('error', 'SCOPE_ESCALATION', `段落 ${segment.id} 对来源 ${ev.id} 的使用范围扩大：证据仅为 ${qualifier(ev.rank)}，却要按 ${out.qualifier} 担保；需明确补证`, { line: segment.line, segment: segment.id, source: ev.id }));
        }
      }
      for (const q of out.quotes) {
        if (q.rank < out.effectiveLevel) {
          add(diagnostic('error', 'SCOPE_ESCALATION', `段落 ${segment.id} 的引注 ${q.ref} 仅为 ${qualifier(q.rank)}，不能支撑 ${out.qualifier} 级别的全段说法`, { line: segment.line, segment: segment.id, source: q.ref }));
        }
      }
    }

    segments.set(segment.id, out);
  }

  function checkGroup(inner, hostSegmentId = null) {
    if (!groups.has(inner.id)) groups.set(inner.id, inner);
    if (!registry.has(inner.source)) {
      add(diagnostic('error', 'UNKNOWN_SOURCE', `成组引用 ${inner.id} 的主来源 ${inner.source} 未登记`, { line: inner.line, segment: hostSegmentId }));
      return;
    }
    for (const member of inner.members) {
      if (!registry.has(member)) {
        add(diagnostic('error', 'UNKNOWN_SOURCE', `成组引用 ${inner.id} 成员 ${member} 未登记`, { line: inner.line, segment: hostSegmentId }));
        continue;
      }
      if (!registry.sameOriginal(inner.source, member)) {
        add(diagnostic('error', 'NOT_SAME_ORIGINAL', `成组引用 ${inner.id}：${member} 与 ${inner.source} 未登记为同一原件，跨站同号材料不得共享证据`, { line: inner.line, segment: hostSegmentId }));
      }
    }
  }

  for (const stmt of ast.statements) {
    if (stmt.kind === 'segment') checkSegment(stmt);
    else if (stmt.kind === 'group') checkGroup(stmt);
  }

  // bundle：拼段后的担保级别同样取最弱；可见注释必须完整保留。
  for (const stmt of ast.statements) {
    if (stmt.kind !== 'bundle') continue;
    const model = { id: stmt.id, line: stmt.line, credit: stmt.credit, segmentIds: [...stmt.segments], level: LEVELS.pending, qualifier: qualifier(LEVELS.pending), segmentLevels: [] };
    for (const sid of stmt.segments) {
      const seg = segments.get(sid);
      if (!seg) {
        add(diagnostic('error', 'UNKNOWN_SEGMENT', `bundle ${stmt.id} 引用了不存在的段落 ${sid}`, { line: stmt.line, bundle: stmt.id }));
        continue;
      }
      model.segmentLevels.push({ id: sid, rank: seg.effectiveLevel });
    }
    model.level = joinLevels(model.segmentLevels.map((s) => s.rank));
    model.qualifier = qualifier(model.level);
    bundles.set(stmt.id, model);
  }

  // publish 目标端必须已登记。
  const publishes = [];
  for (const stmt of ast.statements) {
    if (stmt.kind !== 'publish') continue;
    for (const target of stmt.targets) {
      if (!targets.has(target)) {
        add(diagnostic('error', 'UNKNOWN_TARGET', `发布端 ${target} 未在平台能力中登记`, { line: stmt.line }));
      }
    }
    if (!bundles.has(stmt.bundle)) {
      add(diagnostic('error', 'UNKNOWN_BUNDLE', `publish 的稿件 ${stmt.bundle} 不存在`, { line: stmt.line }));
    }
    publishes.push({ bundle: stmt.bundle, targets: [...stmt.targets], independent: stmt.independent, line: stmt.line });
  }

  // 把每条诊断归因到受影响的 bundle：经段落 -> 引用该段落的 bundle，或直接挂到 bundle 自身。
  const segmentToBundles = new Map();
  for (const [bundleId, model] of bundles) {
    for (const sid of model.segmentIds) {
      if (!segmentToBundles.has(sid)) segmentToBundles.set(sid, []);
      segmentToBundles.get(sid).push(bundleId);
    }
  }
  for (const diag of diagnostics) {
    const owners = new Set();
    if (diag.bundle) owners.add(diag.bundle);
    if (diag.segment && segmentToBundles.has(diag.segment)) {
      for (const id of segmentToBundles.get(diag.segment)) owners.add(id);
    }
    diag.bundles = [...owners];
  }

  return {
    registry,
    targets,
    segments,
    bundles,
    publishes,
    events,
    diagnostics,
    ok: !diagnostics.some((d) => d.severity === 'error'),
    levelName: (rank) => levelName(rank),
  };
}
