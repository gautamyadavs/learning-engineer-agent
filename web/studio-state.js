/**
 * Pure Multi-Version Staging, Splice-Combiner & Offset Re-Anchoring State Machine (`web/studio-state.js` · v0.9.0)
 *
 * Extracted as a zero-DOM ES module shared between `web/app.js` and `src/lib/le-scoring/scorer.test.ts`
 * so multi-step UI transitions (`v1 -> v2 -> v3` partial accepts, `'applied'` vs `'dismissed'` card
 * lifecycle, single-`\n` OLI Tokamak pipe-row combining, and post-PK offset re-anchoring) execute
 * directly under `npm test`.
 */

import { resolveUnitScopedQuoteRange } from './heuristic-analyzer.js';

export function isActiveFinding(f) {
  return Boolean(f && f.decision !== 'dismissed' && f.decision !== 'applied');
}

export function getPostAnchorSeparatorLength(f) {
  if (!f || !f.range || !f.quote || typeof f.replacement !== 'string') return 0;
  if (
    f.replacement.startsWith(`${f.quote}\n\n`) &&
    f.replacement.slice(f.quote.length + 2).trim().length > 0
  ) {
    return 2;
  }
  if (
    f.replacement.startsWith(`${f.quote}\n`) &&
    !f.replacement.startsWith(`${f.quote}\n\n`) &&
    /^\s*\|.*\|\s*$/.test(f.quote) &&
    /^\s*\|.*\|/.test(f.replacement.slice(f.quote.length + 1))
  ) {
    return 1;
  }
  return 0;
}

export function getPreAnchorSeparatorLength(f) {
  if (!f || !f.range || !f.quote || typeof f.replacement !== 'string') return 0;
  if (
    f.replacement.endsWith(`\n\n${f.quote}`) &&
    f.replacement.slice(0, f.replacement.length - f.quote.length - 2).trim().length > 0
  ) {
    return 2;
  }
  return 0;
}

export function isPurePreAnchorPrepend(f) {
  return getPreAnchorSeparatorLength(f) > 0;
}

export function isPurePostAnchorAppend(f) {
  return getPostAnchorSeparatorLength(f) > 0;
}

export function areFindingsMutuallyCombinableOnSameRange(a, b) {
  if (!a?.range || !b?.range || a.check === b.check) return false;
  const aPre = isPurePreAnchorPrepend(a);
  const bPre = isPurePreAnchorPrepend(b);
  const aPost = isPurePostAnchorAppend(a);
  const bPost = isPurePostAnchorAppend(b);

  if (aPre && bPre) {
    return a.range.start === b.range.start && a.range.end === b.range.end;
  }
  if (aPre !== bPre) {
    const pre = aPre ? a : b;
    const other = aPre ? b : a;
    if (isPurePostAnchorAppend(other)) {
      return pre.range.start === other.range.start && pre.range.end === other.range.end;
    }
    return other.range.start === pre.range.start && other.range.end >= pre.range.end;
  }
  if (aPost && bPost) {
    return a.range.start === b.range.start && a.range.end === b.range.end;
  }
  if (aPost !== bPost) {
    const post = aPost ? a : b;
    const base = aPost ? b : a;
    return base.range.end === post.range.end && base.range.start <= post.range.start;
  }
  return false;
}

export function formatReplacementPreservingListStructure(docText, range, replacement) {
  if (!replacement || !replacement.includes('\n') || /\n\s*\n/.test(replacement)) {
    return replacement;
  }
  const lineStart = docText.lastIndexOf('\n', Math.max(0, range.start - 1)) + 1;
  const prefixBeforeRange = docText.slice(lineStart, range.start);
  const listMatch = prefixBeforeRange.match(/^(\s*)(?:([-*•])|(\d+)([.)]))\s+/);
  if (!listMatch) return replacement;

  const indent = listMatch[1] || '';
  const bulletChar = listMatch[2] || '';
  const baseNum = listMatch[3] ? Number(listMatch[3]) : null;
  const numPunc = listMatch[4] || '.';
  const lines = replacement.split('\n').filter((l, i) => i === 0 || l.trim().length > 0);
  if (lines.length <= 1) return replacement;

  return lines
    .map((line, idx) => {
      if (idx === 0) return line;
      const trimmed = line.trim();
      if (/^(?:[-*•]|\d+[.)])\s+/.test(trimmed)) {
        return `${indent}${trimmed}`;
      }
      if (baseNum !== null) {
        return `${indent}${baseNum + idx}${numPunc} ${trimmed}`;
      }
      return `${indent}${bulletChar} ${trimmed}`;
    })
    .join('\n');
}

export function buildMergedAcceptedSpliceGroups(docMarkdown, acceptedFindings) {
  const sortedBottomUp = [...acceptedFindings].sort(
    (a, b) =>
      b.range.end - a.range.end ||
      a.range.start - b.range.start ||
      (a.rank || 0) - (b.rank || 0),
  );
  const groups = [];
  for (const f of sortedBottomUp) {
    const prev = groups[groups.length - 1];
    if (
      prev &&
      prev.items.every((existing) => areFindingsMutuallyCombinableOnSameRange(existing, f))
    ) {
      prev.items.push(f);
      prev.range = {
        start: Math.min(prev.range.start, f.range.start),
        end: Math.max(prev.range.end, f.range.end),
      };
    } else {
      groups.push({ range: { start: f.range.start, end: f.range.end }, items: [f] });
    }
  }

  return groups.map((grp) => {
    let rawCombinedReplacement = '';
    if (grp.items.length === 1) {
      rawCombinedReplacement = grp.items[0].replacement;
    } else {
      const baseItem = grp.items.find(
        (x) => !isPurePostAnchorAppend(x) && !isPurePreAnchorPrepend(x),
      );
      const preItems = grp.items
        .filter((x) => isPurePreAnchorPrepend(x))
        .sort((a, b) => (a.rank || 0) - (b.rank || 0));
      const postItems = grp.items
        .filter((x) => isPurePostAnchorAppend(x))
        .sort((a, b) => (a.rank || 0) - (b.rank || 0));
      const prependedParts = preItems.map((item) => {
        const sepLen = getPreAnchorSeparatorLength(item) || 2;
        return item.replacement.slice(0, item.replacement.length - item.quote.length - sepLen).trim();
      });
      const appendedParts = postItems.map((item) => {
        const sepLen = getPostAnchorSeparatorLength(item) || 2;
        return item.replacement.slice(item.quote.length + sepLen).trim();
      });
      let coreText = baseItem ? baseItem.replacement : grp.items[0].quote;
      if (prependedParts.length > 0) {
        coreText = `${prependedParts.join('\n\n')}\n\n${coreText}`;
      }
      if (appendedParts.length > 0) {
        const isPipeRowGroup =
          /^\s*\|.*\|\s*$/.test(String(coreText).split('\n').slice(-1)[0] || '') &&
          appendedParts.every((p) => /^\s*\|.*\|/.test(p));
        const joinSep = isPipeRowGroup ? '\n' : '\n\n';
        rawCombinedReplacement = `${coreText}${joinSep}${appendedParts.join(joinSep)}`;
      } else {
        rawCombinedReplacement = coreText;
      }
    }
    const orderedItems = [...grp.items].sort((a, b) => (a.rank || 0) - (b.rank || 0));
    const safeReplacement = formatReplacementPreservingListStructure(
      docMarkdown,
      grp.range,
      rawCombinedReplacement,
    );
    return {
      range: grp.range,
      items: orderedItems,
      checkLabel: orderedItems.map((x) => x.check).join(' + '),
      unitLabel: orderedItems[0].unitLabel,
      quote: docMarkdown.slice(grp.range.start, grp.range.end),
      safeReplacement,
    };
  });
}

export function reanchorFindingsList(findings, markdown) {
  const occupiedByUnitCheck = new Map();
  for (const f of findings || []) {
    if (f.decision === 'applied') {
      f.range = null;
      continue;
    }
    if (!f.quote) {
      f.range = null;
      if (f.decision === 'accepted') f.decision = 'pending';
      continue;
    }
    const key = `${f.unit}::${f.check}`;
    const occupied = occupiedByUnitCheck.get(key) || [];
    if (
      f.range &&
      markdown.slice(f.range.start, f.range.end) === f.quote &&
      !occupied.some((r) => f.range.start < r.end && f.range.end > r.start)
    ) {
      occupied.push(f.range);
      occupiedByUnitCheck.set(key, occupied);
      continue;
    }
    f.range = resolveUnitScopedQuoteRange(markdown, f.unit, f.unitLabel, f.quote, occupied);
    if (f.range) {
      occupied.push(f.range);
      occupiedByUnitCheck.set(key, occupied);
    } else if (f.decision === 'accepted') {
      f.decision = 'pending';
    }
  }
}

export function stageAllAvailableFixes(findings, { isQuotaLockedFn } = {}) {
  let stagedCount = 0;
  let stagedAiFixes = (findings || []).filter(
    (x) => x.decision === 'accepted' && !x.userEdited && !x.quotaPreCharged,
  ).length;
  const acceptedFindings = (findings || []).filter((f) => f.decision === 'accepted' && f.range);

  for (const f of findings || []) {
    if (
      f.decision === 'pending' &&
      f.status !== 'minor_risk' &&
      typeof f.replacement === 'string' &&
      f.range &&
      !(isQuotaLockedFn && isQuotaLockedFn(f, stagedAiFixes))
    ) {
      const overlaps = acceptedFindings.some(
        (other) =>
          f.range.start < other.range.end &&
          f.range.end > other.range.start &&
          !areFindingsMutuallyCombinableOnSameRange(f, other),
      );
      if (!overlaps) {
        f.decision = 'accepted';
        acceptedFindings.push(f);
        stagedCount += 1;
        if (!f.userEdited && !f.quotaPreCharged) stagedAiFixes += 1;
      }
    }
  }

  return stagedCount;
}

export function applyAcceptedFixesTransition({
  versions,
  currentVersionIdx,
  findings,
  scoredVersionId,
  auditPayload,
  pkAudit,
  stakes = 'formative',
}) {
  const v = versions[currentVersionIdx];
  if (!v) {
    return { newVer: null, sharedAiFixesApplied: 0, acceptedCount: 0 };
  }

  if (auditPayload && scoredVersionId === v.id && !v.savedAuditSnapshot) {
    v.savedAuditSnapshot = {
      auditPayload: structuredClone(auditPayload),
      findings: structuredClone(
        findings.map((item) =>
          item.decision === 'accepted' ? { ...item, decision: 'pending' } : item,
        ),
      ),
      pkAudit: structuredClone(pkAudit),
      scoredMarkdown: v.markdown,
      scoredLinkedLoMarkdown: v.linkedLoMarkdown,
      stakesAtSnapshot: stakes,
    };
  }

  const accepted = findings.filter(
    (f) => f.decision === 'accepted' && typeof f.replacement === 'string' && f.range,
  );
  const sharedAiFixesApplied = accepted.filter(
    (f) => !f.userEdited && !f.quotaPreCharged,
  ).length;

  let updatedMd = v.markdown;
  const spliceGroups = buildMergedAcceptedSpliceGroups(v.markdown, accepted);
  for (const grp of spliceGroups) {
    updatedMd =
      updatedMd.slice(0, grp.range.start) + grp.safeReplacement + updatedMd.slice(grp.range.end);
  }

  const nextNum = versions.length + 1;
  const newVerId = `v${nextNum}`;
  const newVer = {
    id: newVerId,
    label: `${newVerId} · Applied ${accepted.length} fix${accepted.length === 1 ? '' : 'es'}`,
    title: v.title,
    markdown: updatedMd.replace(/\n{3,}/g, '\n\n'),
    linkedLoMarkdown: v.linkedLoMarkdown,
    savedPkAudit: structuredClone(pkAudit),
  };
  versions.push(newVer);

  for (const f of accepted) {
    f.decision = 'applied';
    f.range = null;
  }

  // Immediately re-anchor all remaining open findings onto newVer.markdown so v2 highlights AND v2->v3 partial accepts never drift!
  reanchorFindingsList(findings, newVer.markdown);

  return {
    newVer,
    newVersionIdx: versions.length - 1,
    sharedAiFixesApplied,
    acceptedCount: accepted.length,
  };
}
