/**
 * Pure Multi-Version Staging, Splice-Combiner, Offset Re-Anchoring & Annotated HTML Renderer (`web/studio-state.js` · v1.0.0)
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

function escapeAnnotatedHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatInlineMarkdown(escaped, { allowInteractiveLinks = true } = {}) {
  const codeTokens = [];
  const mediaAndLinkTokens = [];
  let text = String(escaped ?? '').replace(/`([^`]+)`/g, (_m, codeBody) => {
    const idx = codeTokens.push(`<code>${codeBody}</code>`) - 1;
    return `\x00CODE_${idx}\x00`;
  });

  text = text.replace(
    /!\[\s*([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g,
    (_m, rawAlt) => {
      const cleanAlt = String(rawAlt || '').trim();
      const chipHtml = cleanAlt
        ? `<span class="annotated-media-chip" role="img" aria-label="Image: ${cleanAlt}">🖼 <strong>Image:</strong> ${cleanAlt}</span>`
        : `<span class="annotated-media-chip annotated-media-chip--warn" role="img" aria-label="Image missing alt text">🖼 <strong>Image</strong> (missing alt text)</span>`;
      const idx = mediaAndLinkTokens.push(chipHtml) - 1;
      return `\x00MEDIA_${idx}\x00`;
    },
  );

  text = text.replace(
    /\[([^\]]+)\]\(((?:https?:\/\/|mailto:|\/|#)[^)\s]+)\)/g,
    (_m, rawLabel, rawHref) => {
      const styledLabel = String(rawLabel || '')
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.+?)\*/g, '<em>$1</em>');
      const linkHtml = allowInteractiveLinks
        ? `<a href="${rawHref}" class="annotated-ext-link" target="_blank" rel="noopener noreferrer">${styledLabel} ↗</a>`
        : `<span class="annotated-ext-link">${styledLabel} ↗</span>`;
      const idx = mediaAndLinkTokens.push(linkHtml) - 1;
      return `\x00MEDIA_${idx}\x00`;
    },
  );

  text = text
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>');

  text = text.replace(/\x00MEDIA_(\d+)\x00/g, (_m, idx) => mediaAndLinkTokens[Number(idx)] || '');
  text = text.replace(/\x00CODE_(\d+)\x00/g, (_m, idx) => codeTokens[Number(idx)] || '');
  return text;
}

export function renderMarkdownBlocksToHtml(md) {
  const lines = String(md || '').split('\n');
  const out = [];
  let listTag = null;
  let tableRows = [];
  let inCodeFence = false;
  let codeFenceLang = '';
  let codeLines = [];

  const flushCodeFence = () => {
    if (!inCodeFence && codeLines.length === 0) return;
    const langAttr = codeFenceLang ? ` data-lang="${escapeAnnotatedHtml(codeFenceLang)}"` : '';
    out.push(
      `<pre class="annotated-code-block"><code${langAttr}>${codeLines.join('\n')}</code></pre>`,
    );
    inCodeFence = false;
    codeFenceLang = '';
    codeLines = [];
  };

  const flushList = () => {
    if (listTag) {
      out.push(listTag === 'ol-alpha' ? '</ol>' : `</${listTag}>`);
      listTag = null;
    }
  };

  const flushTable = () => {
    if (tableRows.length === 0) return;
    const parsed = tableRows
      .filter((r) => !/^\|\s*[-:]+/.test(r))
      .map((r) =>
        r
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => formatInlineMarkdown(escapeAnnotatedHtml(c.trim()))),
      );
    if (parsed.length > 0) {
      const isKeyValueCustomElement =
        parsed[0].length === 2 && /CustomElement/i.test(parsed[0][0]);
      const head = `<thead><tr>${parsed[0]
        .map((c) => `<th scope="col">${c}</th>`)
        .join('')}</tr></thead>`;
      const body =
        parsed.length > 1
          ? `<tbody>${parsed
              .slice(1)
              .map((row) =>
                isKeyValueCustomElement && row.length === 2
                  ? `<tr><th scope="row">${row[0]}</th><td>${row[1]}</td></tr>`
                  : `<tr>${row.map((c) => `<td>${c}</td>`).join('')}</tr>`,
              )
              .join('')}</tbody>`
          : '';
      out.push(`<table>${head}${body}</table>`);
    }
    tableRows = [];
  };

  for (const rawLine of lines) {
    const fenceMatch = /^\s*(?:`{3,}|~{3,})([A-Za-z0-9_+-]*)\s*$/.exec(rawLine);
    if (fenceMatch) {
      if (!inCodeFence) {
        flushList();
        flushTable();
        inCodeFence = true;
        codeFenceLang = fenceMatch[1] || '';
        codeLines = [];
      } else {
        flushCodeFence();
      }
      continue;
    }

    if (inCodeFence) {
      codeLines.push(escapeAnnotatedHtml(rawLine));
      continue;
    }

    const trimmed = rawLine.trim();
    if (/^\|.+\|$/.test(trimmed)) {
      flushList();
      tableRows.push(trimmed);
      continue;
    } else {
      flushTable();
    }

    if (!trimmed) {
      flushList();
      continue;
    }

    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      flushList();
      out.push('<hr class="annotated-hr" />');
    } else if (/^####\s+/.test(trimmed)) {
      flushList();
      out.push(
        `<h4>${formatInlineMarkdown(escapeAnnotatedHtml(trimmed.replace(/^####\s+/, '')))}</h4>`,
      );
    } else if (/^###\s+/.test(trimmed)) {
      flushList();
      out.push(
        `<h3>${formatInlineMarkdown(escapeAnnotatedHtml(trimmed.replace(/^###\s+/, '')))}</h3>`,
      );
    } else if (/^##\s+/.test(trimmed)) {
      flushList();
      out.push(
        `<h2>${formatInlineMarkdown(escapeAnnotatedHtml(trimmed.replace(/^##\s+/, '')))}</h2>`,
      );
    } else if (/^#\s+/.test(trimmed)) {
      flushList();
      out.push(
        `<h1>${formatInlineMarkdown(escapeAnnotatedHtml(trimmed.replace(/^#\s+/, '')))}</h1>`,
      );
    } else if (/^>\s?/.test(trimmed)) {
      flushList();
      out.push(
        `<blockquote>${formatInlineMarkdown(escapeAnnotatedHtml(trimmed.replace(/^>\s?/, '')))}</blockquote>`,
      );
    } else if (/^[-*•]\s+/.test(trimmed)) {
      if (listTag !== 'ul') {
        flushList();
        out.push('<ul>');
        listTag = 'ul';
      }
      out.push(
        `<li>${formatInlineMarkdown(escapeAnnotatedHtml(trimmed.replace(/^[-*•]\s+/, '')))}</li>`,
      );
    } else if (/^\d+[.)]\s+/.test(trimmed)) {
      if (listTag !== 'ol') {
        flushList();
        out.push('<ol>');
        listTag = 'ol';
      }
      out.push(
        `<li>${formatInlineMarkdown(escapeAnnotatedHtml(trimmed.replace(/^\d+[.)]\s+/, '')))}</li>`,
      );
    } else if (
      /^(?:\([A-Ea-e]\)|[A-Ea-e][.)])\s+/.test(trimmed) &&
      !/^[A-Ea-e]:\s*(?:Correct|Incorrect)\b/i.test(trimmed)
    ) {
      if (listTag !== 'ol-alpha') {
        flushList();
        out.push('<ol type="A" class="annotated-alpha-list">');
        listTag = 'ol-alpha';
      }
      out.push(
        `<li>${formatInlineMarkdown(
          escapeAnnotatedHtml(trimmed.replace(/^(?:\([A-Ea-e]\)|[A-Ea-e][.)])\s+/, '')),
        )}</li>`,
      );
    } else {
      flushList();
      out.push(`<p>${formatInlineMarkdown(escapeAnnotatedHtml(trimmed))}</p>`);
    }
  }

  flushCodeFence();
  flushList();
  flushTable();
  return out.join('\n');
}

function parseTwoColumnPipeRow(str = '') {
  const m = /^\s*\|\s*([^|\n]*?)\s*\|\s*([^|\n]*?)\s*\|\s*$/.exec(String(str || ''));
  if (!m) return null;
  return { key: m[1].trim(), val: m[2].trim() };
}

export function renderAnnotatedDocumentHtml(markdown = '', findings = [], activeFindingId = null) {
  if (Array.isArray(findings) && findings.length > 0) {
    reanchorFindingsList(findings, markdown);
  }

  const anchored = (findings || [])
    .filter((f) => f.range && isActiveFinding(f))
    .sort(
      (a, b) =>
        a.range.start - b.range.start ||
        (a.decision === 'accepted' ? -1 : 1) - (b.decision === 'accepted' ? -1 : 1) ||
        b.range.end - a.range.end,
    );

  const groups = [];
  for (const f of anchored) {
    const prev = groups[groups.length - 1];
    let gStart = f.range.start;
    let gEnd = f.range.end;
    const rawSlice = markdown.slice(gStart, gEnd);
    const isAcceptedMultiLineBlock =
      f.decision === 'accepted' && f.replacement !== undefined && rawSlice.includes('\n');

    if (rawSlice.includes('\n')) {
      if (isAcceptedMultiLineBlock) {
        if ((gStart === 0 || markdown[gStart - 1] === '\n') && !/^\s*\|/.test(rawSlice)) {
          const firstLinePrefix =
            /^(\s*(?:#{1,6}\s+|>\s*|[-*•]\s+|\d+[.)]\s+|(?:\([A-Ea-e]\)|[A-Ea-e][.)])\s+))/.exec(
              rawSlice,
            );
          if (firstLinePrefix && firstLinePrefix[1].length < rawSlice.length) {
            gStart += firstLinePrefix[1].length;
          }
        }
      } else {
        const firstNl = rawSlice.indexOf('\n');
        if (firstNl > 0) {
          gEnd = gStart + firstNl;
        } else {
          continue;
        }
      }
    }

    const lineSlice = markdown.slice(gStart, gEnd);
    let isTableCellSpan = false;
    if (!lineSlice.includes('\n') && /^\s*\|.*\|\s*$/.test(lineSlice)) {
      const innerMatch = /^\s*\|\s*([^|]+?)\s*\|\s*(.*?)\s*\|\s*$/.exec(lineSlice);
      if (innerMatch) {
        const targetText = innerMatch[2].trim() ? innerMatch[2] : innerMatch[1].trim();
        const relIdx = lineSlice.lastIndexOf(targetText);
        if (relIdx > 0) {
          gStart += relIdx;
          gEnd = gStart + targetText.length;
          isTableCellSpan = true;
        }
      }
    } else if (!lineSlice.includes('\n') && (gStart === 0 || markdown[gStart - 1] === '\n')) {
      const blockPrefixMatch =
        /^(\s*(?:#{1,6}\s+|>\s*|[-*•]\s+|\d+[.)]\s+|(?:\([A-Ea-e]\)|[A-Ea-e][.)])\s+))/.exec(
          lineSlice,
        );
      if (blockPrefixMatch && blockPrefixMatch[1].length < lineSlice.length) {
        gStart += blockPrefixMatch[1].length;
      }
    }

    if (prev && gStart < prev.end) {
      prev.items.push(f);
      if (isAcceptedMultiLineBlock && gEnd > prev.end) {
        prev.end = gEnd;
      }
    } else {
      groups.push({ start: gStart, end: gEnd, isTableCellSpan, items: [f] });
    }
  }

  let cursor = 0;
  const tokens = [];
  const tokenMap = new Map();

  groups.forEach((grp, idx) => {
    if (grp.start < cursor) return;
    tokens.push(markdown.slice(cursor, grp.start));
    const placeholder = `@@LE_HL_${idx}@@`;
    tokenMap.set(placeholder, grp);
    tokens.push(placeholder);
    cursor = grp.end;
  });
  tokens.push(markdown.slice(cursor));

  const markedMd = tokens.join('');
  let html = renderMarkdownBlocksToHtml(markedMd);

  for (const [placeholder, grp] of tokenMap.entries()) {
    const acceptedItems = grp.items.filter(
      (x) => x.decision === 'accepted' && x.replacement !== undefined,
    );
    const acceptedItem = acceptedItems[0];
    const primary =
      acceptedItem ||
      grp.items.find((x) => x.id === activeFindingId) ||
      grp.items.find((x) => x.isBlocker) ||
      grp.items[0];

    const modClass = acceptedItem
      ? 'le-hl--accepted'
      : primary.decision === 'resolved_unverified'
        ? 'le-hl--resolved_unverified'
        : primary.isBlocker
          ? 'le-hl--blocker'
          : primary.status === 'unverified'
            ? 'le-hl--unverified'
            : primary.status === 'minor_risk' || primary.impact === 'low'
              ? 'le-hl--craft'
              : '';
    const activeClass = grp.items.some((x) => x.id === activeFindingId) ? 'is-active' : '';
    const spanText = markdown.slice(grp.start, grp.end);
    const cleanFirstLine = spanText
      .split('\n')[0]
      .replace(/^\s*\|+\s*|\s*\|+\s*$/g, '')
      .replace(/\s*\|\s*/g, ': ')
      .trim();

    const isMultiLineReplacement = Boolean(
      acceptedItem &&
        (String(acceptedItem.quote || '').includes('\n') ||
          String(acceptedItem.replacement || '').includes('\n')),
    );
    const stripLeadingMarker = (s) =>
      String(s || '').replace(
        /^\s*(?:#{1,6}\s+|>\s*|[-*•]\s+|\d+[.)]\s+|(?:\([A-Ea-e]\)|[A-Ea-e][.)])\s+)/,
        '',
      );

    let displaySpan = '';
    if (acceptedItems.length > 1) {
      const labelBase = grp.isTableCellSpan || spanText.includes('\n') ? cleanFirstLine : spanText;
      displaySpan = `${formatInlineMarkdown(escapeAnnotatedHtml(labelBase), { allowInteractiveLinks: false })} <strong>[Staged ${acceptedItems.length} Combined Fixes ✓]</strong>`;
    } else if (acceptedItem) {
      if (isMultiLineReplacement) {
        displaySpan = `${formatInlineMarkdown(escapeAnnotatedHtml(cleanFirstLine || spanText), { allowInteractiveLinks: false })} <strong>[Staged Block Rewrite ✓]</strong>`;
      } else {
        const qRow = parseTwoColumnPipeRow(acceptedItem.quote);
        const rRow = parseTwoColumnPipeRow(acceptedItem.replacement);
        if (qRow && rRow) {
          if (!qRow.val && rRow.val) {
            displaySpan = `${formatInlineMarkdown(escapeAnnotatedHtml(qRow.key), { allowInteractiveLinks: false })} → <strong>${formatInlineMarkdown(
              escapeAnnotatedHtml(`${rRow.key}: ${rRow.val}`),
              { allowInteractiveLinks: false },
            )}</strong>`;
          } else {
            displaySpan = `<del style="opacity:0.7">${formatInlineMarkdown(
              escapeAnnotatedHtml(qRow.val || qRow.key),
              { allowInteractiveLinks: false },
            )}</del> → <strong>${formatInlineMarkdown(
              escapeAnnotatedHtml(rRow.val || rRow.key || '[Removed]'),
              { allowInteractiveLinks: false },
            )}</strong>`;
          }
        } else {
          displaySpan = `<del style="opacity:0.7">${formatInlineMarkdown(
            escapeAnnotatedHtml(stripLeadingMarker(acceptedItem.quote)),
            { allowInteractiveLinks: false },
          )}</del> → <strong>${formatInlineMarkdown(
            escapeAnnotatedHtml(stripLeadingMarker(acceptedItem.replacement) || '[Removed]'),
            { allowInteractiveLinks: false },
          )}</strong>`;
        }
      }
    } else {
      displaySpan = formatInlineMarkdown(escapeAnnotatedHtml(spanText), {
        allowInteractiveLinks: false,
      });
    }

    const badgeLabel = grp.items
      .map((x) => (x.decision === 'accepted' ? `${x.check} ✓` : x.check))
      .join(' · ');
    const allIds = grp.items.map((x) => x.id).join(' ');

    const replacementHtml = `<mark class="le-hl ${modClass} ${activeClass}" data-finding-id="${escapeAnnotatedHtml(
      primary.id,
    )}" data-finding-ids="${escapeAnnotatedHtml(
      allIds,
    )}" tabindex="0" role="button" aria-label="Inspect finding ${escapeAnnotatedHtml(
      badgeLabel,
    )}: ${escapeAnnotatedHtml(primary.title || '')}">${displaySpan}<span class="le-hl__badge">${escapeAnnotatedHtml(
      badgeLabel,
    )}</span></mark>`;

    html = html.replace(placeholder, () => replacementHtml);
  }

  return html;
}
