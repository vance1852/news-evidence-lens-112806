// 发布器：执行编译模型，按平台能力逐端决定发版、换版更正或保留旧版。
// 关键约束：
//  - 可见注释超宽且平台不能换版（patch:false）时，不得裁掉引注后当同一发布，只能 held 并保留证据范围；
//  - 各端状态独立，不能把另一端已换版的状态当本端；
//  - 原始材料修订后，已采用段落发 correction（链回原回执），未采用的按新证据重编译；
//  - 独立稿不并入既有稿件的担保，单独发出。

import { displayWidth, qualifier, levelName } from './levels.mjs';

function snapshotEvidence(model, compiled, registry) {
  const segmentEvidence = [];
  for (const sid of model.segmentIds) {
    const seg = compiled.segments.get(sid);
    segmentEvidence.push({
      segment: sid,
      level: levelName(seg.effectiveLevel),
      qualifier: seg.qualifier,
      escalated: seg.escalated,
      evidence: seg.evidence.map((ev) => ({
        id: ev.id,
        level: levelName(ev.rank),
        reason: ev.reason,
        corroboration: ev.corroboration === true,
        original: registry.get(ev.id)?.original ?? null,
        chain: ev.chain,
      })),
      quotes: seg.quotes.map((q) => ({
        ref: q.ref, as: q.as, note: q.note,
        level: levelName(q.rank), reason: q.reason, chain: q.chain,
      })),
    });
  }
  return segmentEvidence;
}

// 构造端上实际可见的注释文字；返回是否需要裁切以及完整宽度。
function renderCredit(model) {
  const prefix = `【${model.qualifier}】`;
  const full = prefix + model.credit;
  return { full, width: displayWidth(full) };
}

export async function publishCompiled(compiled, { ledger, now = () => new Date().toISOString() } = {}) {
  const receipts = [];
  const { registry, targets, bundles, publishes } = compiled;

  // 先执行修订与平台能力变更事件，使本批次在最新材料状态下发布。
  const revisions = [];
  for (const event of compiled.events) {
    if (event.kind === 'revise') {
      try {
        const change = registry.revise(event.id, event.status);
        revisions.push(change);
      } catch (err) {
        receipts.push(await ledger.append({
          type: 'error', code: err.code, message: err.message, line: event.line, at: now(),
        }));
      }
    } else if (event.kind === 'platform') {
      targets.set(event.id, { credit: event.credit, patch: event.patch });
    }
  }

  // 修订后，已采用段落的证据级别可能变化：重新计算所有段落与 bundle 级别。
  if (revisions.length) recomputeLevels(compiled);

  // 问题 bundle 集合：编译器已把每条错误诊断归因到具体 bundle，只阻断相关稿件。
  const blockedBundles = new Set();
  for (const diag of compiled.diagnostics) {
    if (diag.severity !== 'error') continue;
    for (const bundleId of diag.bundles ?? []) blockedBundles.add(bundleId);
  }

  for (const publish of publishes) {
    const model = bundles.get(publish.bundle);
    if (!model) continue;
    if (blockedBundles.has(model.id)) {
      for (const platform of publish.targets) {
        const previous = ledger.latest(model.id, platform);
        receipts.push(await ledger.append({
          type: 'blocked',
          bundle: model.id,
          platform,
          at: now(),
          reason: 'COMPILE_ERROR',
          detail: `稿件 ${model.id} 存在编译错误，保留旧版与证据范围，不发新稿`,
          priorState: previous?.type ?? null,
          priorReceiptSeq: previous?.seq ?? null,
        }));
      }
      continue;
    }
    const { full, width } = renderCredit(model);

    for (const platform of publish.targets) {
      const capability = targets.get(platform);
      if (!capability) continue;
      const previous = ledger.latest(model.id, platform);
      const evidence = snapshotEvidence(model, compiled, registry);
      const base = {
        bundle: model.id,
        platform,
        independent: publish.independent,
        level: levelName(model.level),
        qualifier: model.qualifier,
        creditText: full,
        creditWidth: width,
        capacity: capability.credit,
        patchCapable: capability.patch,
        evidence,
        revisions: revisions.map((r) => ({ ...r })),
      };

      const fits = width <= capability.credit;

      if (!fits && !capability.patch) {
        // 小屏放不下完整注释，又只能换一组文字：保留证据范围、撤回待确认，
        // 绝不能把另一端已换版的状态当本端。
        receipts.push(await ledger.append({
          ...base,
          type: 'held',
          at: now(),
          reason: 'CREDIT_OVERFLOW_NO_PATCH',
          detail: `可见注释需要 ${width} 码点，${platform} 端仅 ${capability.credit} 且不具备换版能力；原话与引述关系不得裁切`,
          priorState: previous?.type ?? null,
          priorReceiptSeq: previous?.seq ?? null,
        }));
        continue;
      }

      if (!fits && capability.patch) {
        // 网页端可换版：发出带完整注释的新版；若该端已有发布，则为更正链。
        const type = previous && previous.type === 'aired' ? 'correction' : 'aired';
        receipts.push(await ledger.append({
          ...base,
          type,
          at: now(),
          replacedReceiptSeq: previous?.seq ?? null,
          detail: `注释宽度 ${width} 超出旧版排版，已换版保留完整出处`,
        }));
        continue;
      }

      // 宽度足够：材料被修订过且该端已发过稿 -> 更正；否则正常发版。
      const touchedByRevision = revisions.length && model.segmentIds.some((sid) =>
        compiled.segments.get(sid)?.evidence.some((ev) => revisions.some((r) => r.id === ev.id || ev.chain?.some((node) => node.id === r.id))));
      const type = previous && (previous.type === 'aired' || previous.type === 'correction') && touchedByRevision
        ? 'correction'
        : 'aired';
      receipts.push(await ledger.append({
        ...base,
        type,
        at: now(),
        replacedReceiptSeq: type === 'correction' ? previous.seq : null,
      }));
    }
  }

  return receipts;
}

// 修订后重算：沿当前登记处重新求每个段落与 bundle 的有效级别。
export function recomputeLevels(compiled) {
  const { registry, segments, bundles } = compiled;
  for (const segment of segments.values()) {
    const ranks = [];
    for (const ev of segment.evidence) {
      const level = registry.effectiveLevel(ev.id);
      ev.rank = level.rank;
      ev.reason = level.reason;
      ev.chain = registry.provenanceChain(ev.id);
      ranks.push(level.rank);
    }
    for (const q of segment.quotes) {
      const level = registry.effectiveLevel(q.ref);
      q.rank = level.rank;
      q.reason = level.reason;
      q.chain = registry.provenanceChain(q.ref);
      ranks.push(level.rank);
    }
    segment.effectiveLevel = Math.min(...ranks);
    segment.qualifier = qualifier(segment.effectiveLevel);
  }
  for (const model of bundles.values()) {
    model.segmentLevels = model.segmentIds.map((sid) => ({ id: sid, rank: segments.get(sid)?.effectiveLevel ?? 0 }));
    model.level = Math.min(...model.segmentLevels.map((s) => s.rank));
    model.qualifier = qualifier(model.level);
  }
}

// 把 scenario.issued 里的实际交接记录种入账本，保证查询覆盖演练前的已发稿。
export async function seedLedgerFromScenario(scenario, ledger, { registry, bundles, now = () => new Date().toISOString() } = {}) {
  const contentById = new Map((scenario.content ?? []).map((item) => [item.id, item]));
  for (const item of scenario.issued ?? []) {
    const model = bundles?.get(item.id);
    const evidence = item.uses.map((id) => ({
      id,
      level: registry?.has(id) ? levelName(registry.effectiveLevel(id).rank) : 'unknown',
      chain: registry?.has(id) ? registry.provenanceChain(id) : [],
    }));
    await ledger.append({
      type: item.state === 'aired' ? 'aired' : 'held',
      bundle: item.id,
      platform: item.platform,
      independent: false,
      seed: true,
      creditText: contentById.get(item.id)?.credit ?? null,
      evidenceSnapshot: evidence,
      content: contentById.get(item.id)?.text ?? null,
      at: now(),
    });
  }
}
