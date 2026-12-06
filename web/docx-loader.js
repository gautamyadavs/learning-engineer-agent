/**
 * Zero-dependency browser & Node file reader supporting `.md`, `.txt`, `.html`, `.json`,
 * and Microsoft Word `.docx` (via native `DecompressionStream('deflate-raw')` reading
 * `word/document.xml` — preserving Word `<w:tbl>` tables such as CMU OLI Tokamak
 * `| CustomElement | MCQ / Dropdown / CATA / Matching / Notebook |` authoring tables!).
 */

export async function extractMarkdownFromFile(file) {
  const name = file.name || 'Uploaded Document';
  const ext = name.split('.').pop()?.toLowerCase() || '';

  if (ext === 'docx') {
    return extractDocxToMarkdown(await file.arrayBuffer(), name);
  }

  const rawText = await file.text();
  if (ext === 'html' || ext === 'htm') {
    return htmlToCleanMarkdown(rawText);
  }

  return rawText.replace(/\r\n/g, '\n');
}

function formatOrderedItemMarker(typeOrStyle = '', zeroIdx = 0, startNum = 1) {
  const n = Math.max(0, (Number(startNum) || 1) - 1 + zeroIdx);
  const styleUpper = /\blist-style-type\s*:\s*(?:upper-alpha|upper-latin)\b/i.test(typeOrStyle);
  const styleLower = /\blist-style-type\s*:\s*(?:lower-alpha|lower-latin)\b/i.test(typeOrStyle);
  const typeMatch = /\btype\s*=\s*["']?([AaIi1])["']?/i.exec(typeOrStyle);
  const explicitType = typeMatch ? typeMatch[1] : '';

  if (explicitType === 'A' || styleUpper) {
    return `${String.fromCharCode(65 + (n % 26))}.`;
  }
  if (explicitType === 'a' || styleLower) {
    return `${String.fromCharCode(97 + (n % 26))}.`;
  }
  return `${n + 1}.`;
}

export function shouldConvertPastedHtmlToMarkdown(html = '', plain = '') {
  const rawHtml = String(html || '');
  const rawPlain = String(plain || '');
  if (!rawHtml.trim()) return false;
  if (/^\s*#{1,6}\s+|\n\s*[-*]\s+\[[xX ]\]|\n\s*\|.*\|\s*\n\s*\|\s*---/m.test(rawPlain)) {
    return false;
  }
  return (
    /<(?:h[1-6]|table|li|ol|ul|strong|b|img)\b/i.test(rawHtml) ||
    /<a\b[^>]*href=/i.test(rawHtml) ||
    /\bid=["']docs-internal-guid-/i.test(rawHtml) ||
    /\bstyle=["'][^"']*font-weight\s*:\s*(?:[6-9]00|bold)\b/i.test(rawHtml)
  );
}

function parseInlineSpanTypography(styleAttr = '') {
  const s = String(styleAttr || '');
  const isBold = /\bfont-weight\s*:\s*(?:[6-9]00|bold|bolder)\b/i.test(s);
  const isItalic = /\bfont-style\s*:\s*italic\b/i.test(s);
  const ptMatch = /\bfont-size\s*:\s*(\d+(?:\.\d+)?)\s*pt\b/i.exec(s);
  const pxMatch = /\bfont-size\s*:\s*(\d+(?:\.\d+)?)\s*px\b/i.exec(s);
  const ptSize = ptMatch
    ? Number(ptMatch[1])
    : pxMatch
      ? Number(pxMatch[1]) * 0.75
      : 0;
  return { isBold, isItalic, ptSize };
}

function wrapMarkdownInlineRun(text = '', marker = '**') {
  const str = String(text || '');
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(str);
  if (!m || !m[2].trim()) return str;
  const inner = m[2];
  if (marker === '**' && /^\*\*[\s\S]*\*\*$/.test(inner.trim())) return str;
  return `${m[1]}${marker}${inner}${marker}${m[3]}`;
}

export function htmlToCleanMarkdown(html) {
  let doc = null;
  if (typeof DOMParser !== 'undefined') {
    doc = new DOMParser().parseFromString(html, 'text/html');
  }
  if (!doc) {
    // Lightweight Node-safe fallback when DOMParser is absent in headless tests
    let cleaned = String(html || '')
      .replace(/<img\b[^>]*>/gi, (imgTag) => {
        const alt = imgTag.match(/\balt=["']([^"']*)["']/i)?.[1]?.trim() || '';
        const src = imgTag.match(/\bsrc=["']([^"']+)["']/i)?.[1]?.trim() || '';
        if (src && !/^(?:javascript|data|vbscript):/i.test(src)) return `![${alt}](${src})`;
        return alt ? `[Image: ${alt}]` : '';
      })
      .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, txt) => {
        const cleanTxt = txt.replace(/<[^>]+>/g, '').trim() || href;
        return /^https?:\/\//i.test(href) ? `[${cleanTxt}](${href})` : cleanTxt;
      })
      .replace(/<p\b[^>]*>\s*<span\b([^>]*)>((?:(?!<span\b)[\s\S])*?)<\/span>\s*<\/p>/gi, (full, spanAttrs, inner) => {
        const styleVal = spanAttrs.match(/\bstyle=["']([^"']+)["']/i)?.[1] || '';
        const typo = parseInlineSpanTypography(styleVal);
        const plainTxt = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
        if (!plainTxt) return '';
        if (typo.ptSize >= 16 && plainTxt.length <= 140 && !/\?$/.test(plainTxt)) {
          return `\n## ${plainTxt}\n`;
        }
        if (typo.ptSize >= 13.5 && typo.isBold && plainTxt.length <= 120 && !/\?$/.test(plainTxt)) {
          return `\n### ${plainTxt}\n`;
        }
        return full;
      });

    for (let pass = 0; pass < 4 && /<span\b/i.test(cleaned); pass++) {
      cleaned = cleaned.replace(
        /<span\b([^>]*)>((?:(?!<span\b)[\s\S])*?)<\/span>/gi,
        (_, spanAttrs, inner) => {
          const styleVal = spanAttrs.match(/\bstyle=["']([^"']+)["']/i)?.[1] || '';
          const typo = parseInlineSpanTypography(styleVal);
          let out = inner;
          if (typo.isBold) out = wrapMarkdownInlineRun(out, '**');
          else if (typo.isItalic) out = wrapMarkdownInlineRun(out, '*');
          return out;
        },
      );
    }

    return cleaned
      .replace(/<(?:strong|b)\b([^>]*)>([\s\S]*?)<\/(?:strong|b)>/gi, (_, bAttrs, inner) => {
        const bStyle = bAttrs.match(/\bstyle=["']([^"']+)["']/i)?.[1] || '';
        if (/\bfont-weight\s*:\s*(?:normal|[1-4]00)\b/i.test(bStyle)) return inner;
        return wrapMarkdownInlineRun(inner, '**');
      })
      .replace(/<(?:em|i)\b([^>]*)>([\s\S]*?)<\/(?:em|i)>/gi, (_, iAttrs, inner) => {
        const iStyle = iAttrs.match(/\bstyle=["']([^"']+)["']/i)?.[1] || '';
        if (/\bfont-style\s*:\s*normal\b/i.test(iStyle)) return inner;
        return wrapMarkdownInlineRun(inner, '*');
      })
      .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
      .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
      .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
      .replace(/<h4\b[^>]*>([\s\S]*?)<\/h4>/gi, '\n#### $1\n')
      .replace(/<h5\b[^>]*>([\s\S]*?)<\/h5>/gi, '\n#### $1\n')
      .replace(/<h6\b[^>]*>([\s\S]*?)<\/h6>/gi, '\n#### $1\n')
      .replace(/<ol\b([^>]*)>([\s\S]*?)<\/ol>/gi, (_, olAttrs, listHtml) => {
        const startVal = Number(/\bstart\s*=\s*["']?(\d+)["']?/i.exec(olAttrs || '')?.[1] || '1');
        const items = Array.from(listHtml.matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li>/gi))
          .map((m, i) => {
            const combinedAttrs = `${olAttrs || ''} ${m[1] || ''}`;
            const marker = formatOrderedItemMarker(combinedAttrs, i, startVal);
            const txt = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
            return txt ? `${marker} ${txt}` : '';
          })
          .filter(Boolean);
        return items.length > 0 ? `\n\n${items.join('\n')}\n\n` : '';
      })
      .replace(/<ul\b[^>]*>([\s\S]*?)<\/ul>/gi, (_, listHtml) => {
        const items = Array.from(listHtml.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi))
          .map((m) => `- ${m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()}`)
          .filter((s) => s !== '-');
        return items.length > 0 ? `\n\n${items.join('\n')}\n\n` : '';
      })
      .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1\n')
      .replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, '\n$1\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_, tblHtml) => {
        const rows = Array.from(tblHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)).map((rm) =>
          Array.from(rm[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)).map((cm) =>
            cm[1].replace(/<[^>]+>/g, '').trim().replace(/\|/g, '\\|'),
          ),
        ).filter((r) => r.length > 0);
        if (rows.length === 0) return '';
        const cols = Math.max(...rows.map((r) => r.length));
        const pad = (r) => `| ${[...r, ...Array(Math.max(0, cols - r.length)).fill('')].join(' | ')} |`;
        const sep = `| ${Array(cols).fill('---').join(' | ')} |`;
        return `\n\n${[pad(rows[0]), sep, ...rows.slice(1).map(pad)].join('\n')}\n\n`;
      })
      .replace(/<[^>]+>/g, '')
      .replace(/\*\*\s*\*\*/g, ' ')
      .replace(/&gt;/g, '>')
      .replace(/&lt;/g, '<')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/^\s*(?:[-*•]\s*)?☐\s+/gm, '- [ ] ')
      .replace(/^\s*(?:[-*•]\s*)?[☑☒]\s+/gm, '- [x] ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  const lines = [];

  function walk(node) {
    if (node.nodeType === 3) {
      return node.textContent || '';
    }
    if (node.nodeType !== 1) {
      return '';
    }
    const tag = node.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style') return '';

    if (tag === 'table') {
      const trs = Array.from(node.querySelectorAll('tr'));
      const tableRows = trs
        .map((tr) =>
          Array.from(tr.querySelectorAll(':scope > th, :scope > td')).map((c) =>
            walk(c).replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|'),
          ),
        )
        .filter((r) => r.length > 0 && r.some(Boolean));
      if (tableRows.length === 0) return '';
      const colCount = Math.max(...tableRows.map((r) => r.length));
      const padRow = (r) => {
        const copy = [...r];
        while (copy.length < colCount) copy.push('');
        return `| ${copy.join(' | ')} |`;
      };
      const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
      return `\n\n${[padRow(tableRows[0]), sep, ...tableRows.slice(1).map(padRow)].join('\n')}\n\n`;
    }

    if (tag === 'ol' || tag === 'ul') {
      const liNodes = Array.from(node.children).filter(
        (ch) => ch.tagName && ch.tagName.toLowerCase() === 'li',
      );
      if (liNodes.length > 0) {
        const olType = node.getAttribute('type') || '';
        const olStyle = node.getAttribute('style') || '';
        const startNum = Number(node.getAttribute('start') || '1') || 1;
        const combinedOlSpec = `${olType ? `type="${olType}"` : ''} ${olStyle}`;
        const items = liNodes
          .map((li, idx) => {
            const txt = walk(li).replace(/\s+/g, ' ').trim();
            if (!txt) return '';
            if (tag === 'ol') {
              const liStyle = li.getAttribute('style') || '';
              const marker = formatOrderedItemMarker(`${combinedOlSpec} ${liStyle}`, idx, startNum);
              return `${marker} ${txt}`;
            }
            return `- ${txt}`;
          })
          .filter(Boolean);
        return items.length > 0 ? `\n\n${items.join('\n')}\n\n` : '';
      }
    }

    if (tag === 'p') {
      const elementChildren = Array.from(node.children);
      const nonEmptyTextSiblings = Array.from(node.childNodes).filter(
        (ch) => ch.nodeType === 3 && (ch.textContent || '').trim().length > 0,
      );
      if (
        elementChildren.length === 1 &&
        nonEmptyTextSiblings.length === 0 &&
        elementChildren[0].tagName?.toLowerCase() === 'span'
      ) {
        const typo = parseInlineSpanTypography(elementChildren[0].getAttribute('style') || '');
        const rawHeadingText = (elementChildren[0].textContent || '').replace(/\s+/g, ' ').trim();
        if (rawHeadingText && typo.ptSize >= 16 && rawHeadingText.length <= 140 && !/\?$/.test(rawHeadingText)) {
          return `\n## ${rawHeadingText}\n`;
        }
        if (
          rawHeadingText &&
          typo.ptSize >= 13.5 &&
          typo.isBold &&
          rawHeadingText.length <= 120 &&
          !/\?$/.test(rawHeadingText)
        ) {
          return `\n### ${rawHeadingText}\n`;
        }
      }
    }

    const childrenText = Array.from(node.childNodes).map(walk).join('');
    if (tag === 'span') {
      const typo = parseInlineSpanTypography(node.getAttribute('style') || '');
      if (typo.isBold) return wrapMarkdownInlineRun(childrenText, '**');
      if (typo.isItalic) return wrapMarkdownInlineRun(childrenText, '*');
      return childrenText;
    }
    if (tag === 'a') {
      const href = (node.getAttribute('href') || '').trim();
      const label = childrenText.trim() || href;
      return /^https?:\/\//i.test(href) ? `[${label}](${href})` : label;
    }
    if (tag === 'img') {
      const src = (node.getAttribute('src') || '').trim();
      const alt = (node.getAttribute('alt') || '').trim();
      return src ? `![${alt}](${src})` : '';
    }
    if (tag === 'h1') return `\n# ${childrenText.trim()}\n`;
    if (tag === 'h2') return `\n## ${childrenText.trim()}\n`;
    if (tag === 'h3') return `\n### ${childrenText.trim()}\n`;
    if (tag === 'h4' || tag === 'h5' || tag === 'h6') return `\n#### ${childrenText.trim()}\n`;
    if (tag === 'strong' || tag === 'b') {
      const bStyle = node.getAttribute('style') || '';
      if (/\bfont-weight\s*:\s*(?:normal|[1-4]00)\b/i.test(bStyle)) return childrenText;
      return wrapMarkdownInlineRun(childrenText, '**');
    }
    if (tag === 'em' || tag === 'i') {
      const iStyle = node.getAttribute('style') || '';
      if (/\bfont-style\s*:\s*normal\b/i.test(iStyle)) return childrenText;
      return wrapMarkdownInlineRun(childrenText, '*');
    }
    if (tag === 'code') return childrenText.trim() ? `\`${childrenText.trim()}\`` : '';
    if (tag === 'li') return `\n- ${childrenText.trim()}\n`;
    if (tag === 'p' || tag === 'div') return `\n${childrenText.trim()}\n`;
    if (tag === 'br') return '\n';
    return childrenText;
  }

  lines.push(walk(doc.body));
  return lines
    .join('\n')
    .replace(/\*\*\s*\*\*/g, ' ')
    .replace(/^\s*(?:[-*•]\s*)?☐\s+/gm, '- [ ] ')
    .replace(/^\s*(?:[-*•]\s*)?[☑☒]\s+/gm, '- [x] ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseDocxNumberingFormats(numberingXml = '') {
  const raw = String(numberingXml || '');
  const abstractFmtMap = new Map();
  const numIdFmtMap = new Map();
  if (!raw.trim()) return numIdFmtMap;

  const absRe = /<w:abstractNum\b[^>]*w:abstractNumId="([^"]+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/gi;
  let absMatch;
  while ((absMatch = absRe.exec(raw)) !== null) {
    const absId = absMatch[1];
    const absBody = absMatch[2];
    const lvlRe = /<w:lvl\b[^>]*w:ilvl="([^"]+)"[^>]*>([\s\S]*?)<\/w:lvl>/gi;
    let lvlMatch;
    while ((lvlMatch = lvlRe.exec(absBody)) !== null) {
      const ilvl = lvlMatch[1];
      const fmt = /<w:numFmt\b[^>]*w:val="([^"]+)"/i.exec(lvlMatch[2])?.[1] || 'bullet';
      abstractFmtMap.set(`${absId}:${ilvl}`, fmt);
    }
  }

  const numRe = /<w:num\b[^>]*w:numId="([^"]+)"[^>]*>([\s\S]*?)<\/w:num>/gi;
  let numMatch;
  while ((numMatch = numRe.exec(raw)) !== null) {
    const numId = numMatch[1];
    const numBody = numMatch[2];
    const absId = /<w:abstractNumId\b[^>]*w:val="([^"]+)"/i.exec(numBody)?.[1];
    if (absId !== undefined) {
      for (let l = 0; l <= 8; l++) {
        const inherited = abstractFmtMap.get(`${absId}:${l}`);
        if (inherited) numIdFmtMap.set(`${numId}:${l}`, inherited);
      }
    }
    const ovrRe = /<w:lvlOverride\b[^>]*w:ilvl="([^"]+)"[^>]*>([\s\S]*?)<\/w:lvlOverride>/gi;
    let ovrMatch;
    while ((ovrMatch = ovrRe.exec(numBody)) !== null) {
      const fmt = /<w:numFmt\b[^>]*w:val="([^"]+)"/i.exec(ovrMatch[2])?.[1];
      if (fmt) numIdFmtMap.set(`${numId}:${ovrMatch[1]}`, fmt);
    }
  }

  return numIdFmtMap;
}

export function parseDocxRelationships(relsXmlText = '') {
  const relsMap = new Map();
  const raw = String(relsXmlText || '');
  if (!raw.trim()) return relsMap;

  const relRegex = /<Relationship\b([^>]*?)\/?>/gi;
  let match;
  while ((match = relRegex.exec(raw)) !== null) {
    const attrs = match[1];
    const id = /\bId="([^"]+)"/i.exec(attrs)?.[1];
    const target = /\bTarget="([^"]+)"/i.exec(attrs)?.[1];
    if (id && target) {
      relsMap.set(id, decodeXmlEntities(target));
    }
  }
  return relsMap;
}

function extractDrawingMarkdown(drawingXml = '', relsMap = new Map()) {
  const descr =
    /<wp:docPr\b[^>]*\bdescr="([^"]*)"/i.exec(drawingXml)?.[1] ??
    /<pic:cNvPr\b[^>]*\bdescr="([^"]*)"/i.exec(drawingXml)?.[1] ??
    '';
  const title =
    /<wp:docPr\b[^>]*\btitle="([^"]*)"/i.exec(drawingXml)?.[1] ??
    /<v:imagedata\b[^>]*\bo:title="([^"]*)"/i.exec(drawingXml)?.[1] ??
    '';
  const picName =
    /<pic:cNvPr\b[^>]*\bname="([^"]*)"/i.exec(drawingXml)?.[1] ??
    /<wp:docPr\b[^>]*\bname="([^"]*)"/i.exec(drawingXml)?.[1] ??
    '';

  const cleanDescr = decodeXmlEntities(descr).trim();
  const cleanTitle = decodeXmlEntities(title).trim();
  const cleanPicName = decodeXmlEntities(picName).trim();

  const altText =
    cleanDescr ||
    cleanTitle ||
    (/\.(?:png|jpe?g|gif|svg|webp|bmp)$/i.test(cleanPicName) ? cleanPicName : '');

  const embedId =
    /<a:blip\b[^>]*\br:(?:embed|link)="([^"]+)"/i.exec(drawingXml)?.[1] ||
    /<v:imagedata\b[^>]*\br:id="([^"]+)"/i.exec(drawingXml)?.[1] ||
    '';
  const target = (embedId && relsMap.get(embedId)) || 'word/media/image.png';
  return `![${altText}](${target})`;
}

function extractRunsTextFromParagraphXml(
  pXml,
  preserveInlineBold = true,
  relsMap = new Map(),
) {
  const tokenRegex =
    /<w:hyperlink\b([^>]*)>([\s\S]*?)<\/w:hyperlink>|<w:sdt\b[^>]*>([\s\S]*?)<\/w:sdt>|<w:r(?:\s[^>]*)?>([\s\S]*?)<\/w:r>/g;
  const segments = [];
  let tokMatch;

  while ((tokMatch = tokenRegex.exec(pXml)) !== null) {
    if (tokMatch[1] !== undefined) {
      const linkAttrs = tokMatch[1];
      const linkInner = tokMatch[2];
      const rId = /\br:id="([^"]+)"/i.exec(linkAttrs)?.[1] || '';
      const anchor = /\bw:anchor="([^"]+)"/i.exec(linkAttrs)?.[1] || '';
      const linkText = extractRunsTextFromParagraphXml(linkInner, false, relsMap);
      const href = (rId && relsMap.get(rId)) || (anchor ? `#${anchor}` : '');
      if (linkText || href) {
        segments.push({
          text: href ? `[${linkText || href}](${href})` : linkText,
          bold: false,
        });
      }
      continue;
    }

    if (tokMatch[3] !== undefined) {
      const sdtInner = tokMatch[3];
      const isCheckboxSdt = /<w14:checkbox\b|<w:checkBox\b/i.test(sdtInner);
      const contentXml =
        /<w:sdtContent\b[^>]*>([\s\S]*?)<\/w:sdtContent>/i.exec(sdtInner)?.[1] || sdtInner;
      const innerText = extractRunsTextFromParagraphXml(
        contentXml,
        preserveInlineBold,
        relsMap,
      );
      if (isCheckboxSdt) {
        const isChecked =
          /<w14:checked\b[^>]*val="(?:1|true|on)"/i.test(sdtInner) ||
          /<w:checked(?:\s+w:val="(?:1|true|on)")?\s*\/>/i.test(sdtInner) ||
          /^[☑☒]/.test(innerText.trim());
        const restLabel = innerText.replace(/^\s*[☐☑☒]\s*/, '').trim();
        segments.push({
          text: restLabel ? `${isChecked ? '☑' : '☐'} ${restLabel}` : `${isChecked ? '☑' : '☐'} `,
          bold: false,
        });
      } else if (innerText) {
        segments.push({ text: innerText, bold: false });
      }
      continue;
    }

    const rBody = tokMatch[4] || '';
    const drawingMatch = /<w:drawing\b[\s\S]*?<\/w:drawing>|<w:pict\b[\s\S]*?<\/w:pict>/i.exec(
      rBody,
    );
    if (drawingMatch) {
      segments.push({
        text: extractDrawingMarkdown(drawingMatch[0], relsMap),
        bold: false,
      });
    }
    if (/<w:checkBox\b/i.test(rBody)) {
      const checked =
        /<w:checked(?:\s+w:val="(?:1|true|on)")?\s*\/>|<w:default\s+w:val="(?:1|true)"/i.test(
          rBody,
        );
      segments.push({ text: `${checked ? '☑' : '☐'} `, bold: false });
    }

    const tRegex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
    const runTexts = [];
    let tm;
    while ((tm = tRegex.exec(rBody)) !== null) {
      runTexts.push(decodeXmlEntities(tm[1]));
    }
    const rawRun = runTexts.join('');
    if (!rawRun) continue;
    const hasBoldTag =
      preserveInlineBold &&
      /<w:b(?:\s+w:val="(?:true|1|on)")?\s*\/>|<w:b>(?!.*w:val="(?:false|0)")/i.test(rBody) &&
      !/<w:b\s+w:val="(?:false|0|off)"/i.test(rBody);
    segments.push({ text: rawRun, bold: hasBoldTag });
  }

  if (segments.length === 0) {
    const fallbackTexts = [];
    const tRegex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
    let m;
    while ((m = tRegex.exec(pXml)) !== null) {
      fallbackTexts.push(decodeXmlEntities(m[1]));
    }
    return fallbackTexts.join('').replace(/\s+/g, ' ').trim();
  }

  // Merge adjacent bold segments so split Word runs ("LO", "1", ":") become "**LO1:**" rather than "**LO****1****:**"!
  const merged = [];
  for (const seg of segments) {
    const prev = merged[merged.length - 1];
    if (prev && prev.bold === seg.bold) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }

  const formatted = merged
    .map((seg) => {
      if (!seg.bold || !seg.text.trim()) return seg.text;
      const lead = seg.text.match(/^\s*/)?.[0] || '';
      const trail = seg.text.match(/\s*$/)?.[0] || '';
      return `${lead}**${seg.text.trim()}**${trail}`;
    })
    .join('');

  return formatted.replace(/\s+/g, ' ').trim();
}

/**
 * Converts `word/document.xml` from a `.docx` archive into clean GitHub-Flavored Markdown,
 * preserving headings/lists (`<w:p>`), Word numbering formats (`word/numbering.xml` -> `A.` / `1.` / `-`),
 * inline bold (`<w:b/>`), Word hyperlinks + embedded images (`word/_rels/document.xml.rels`),
 * Word checkbox controls (`<w14:checkbox>`/`<w:checkBox>`), AND Word tables (`<w:tbl>`).
 */
export function docxXmlToCleanMarkdown(
  xmlText,
  fallbackTitle = 'Uploaded Document',
  numberingXmlText = '',
  relsXmlText = '',
) {
  const bodyMatch = /<w:body(?:\s[^>]*)?>([\s\S]*?)<\/w:body>/.exec(String(xmlText || ''));
  const bodyXml = bodyMatch ? bodyMatch[1] : String(xmlText || '');
  const numFmtMap = parseDocxNumberingFormats(numberingXmlText);
  const relsMap = parseDocxRelationships(relsXmlText);

  // Tokenize top-level <w:tbl>...</w:tbl> and <w:p>...</w:p> blocks in document order
  const blockRegex = /<w:tbl(?:\s[^>]*)?>[\s\S]*?<\/w:tbl>|<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g;
  const mdBlocks = [];
  let activeListKey = null;
  let activeListItems = [];
  let blockMatch;

  const flushActiveList = () => {
    if (activeListItems.length > 0) {
      mdBlocks.push(activeListItems.join('\n'));
      activeListItems = [];
      activeListKey = null;
    }
  };

  while ((blockMatch = blockRegex.exec(bodyXml)) !== null) {
    const block = blockMatch[0];
    if (block.startsWith('<w:tbl')) {
      flushActiveList();
      const rowRegex = /<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g;
      const tableRows = [];
      let rowMatch;
      while ((rowMatch = rowRegex.exec(block)) !== null) {
        const rowXml = rowMatch[1];
        const cellRegex = /<w:tc(?:\s[^>]*)?>([\s\S]*?)<\/w:tc>/g;
        const cells = [];
        let cellMatch;
        while ((cellMatch = cellRegex.exec(rowXml)) !== null) {
          const cellXml = cellMatch[1];
          const pRegex = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
          const cellParas = [];
          let pMatch;
          while ((pMatch = pRegex.exec(cellXml)) !== null) {
            // Keep Tokamak table keys plain (unbolded) so CustomElement / LO / Stem keys match cleanly
            const pText = extractRunsTextFromParagraphXml(pMatch[0], false, relsMap);
            if (pText) cellParas.push(pText);
          }
          cells.push(cellParas.join(' — ').replace(/\|/g, '\\|'));
        }
        if (cells.length > 0 && cells.some((c) => c.length > 0)) {
          tableRows.push(cells);
        }
      }

      if (tableRows.length > 0) {
        const colCount = Math.max(...tableRows.map((r) => r.length));
        const padRow = (r) => {
          const copy = [...r];
          while (copy.length < colCount) copy.push('');
          return `| ${copy.join(' | ')} |`;
        };
        const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
        const tableMd = [padRow(tableRows[0]), sep, ...tableRows.slice(1).map(padRow)].join('\n');
        mdBlocks.push(tableMd);
      }
    } else {
      const styleMatch = /<w:pStyle[^>]*w:val="([^"]+)"/i.exec(block);
      const pStyle = styleMatch ? styleMatch[1] : '';
      const isHeading = /Heading[1234]|Title/i.test(pStyle);
      const trimmed = extractRunsTextFromParagraphXml(block, !isHeading, relsMap);
      if (!trimmed) continue;
      const isList = /<w:numPr[\s>]/.test(block);
      const unicodeCheckboxMatch = /^([☐☑☒])\s+([\s\S]+)$/.exec(trimmed);

      if (/Heading1|Title/i.test(pStyle)) {
        flushActiveList();
        mdBlocks.push(`# ${trimmed}`);
      } else if (/Heading2/i.test(pStyle)) {
        flushActiveList();
        mdBlocks.push(`## ${trimmed}`);
      } else if (/Heading3/i.test(pStyle)) {
        flushActiveList();
        mdBlocks.push(`### ${trimmed}`);
      } else if (/Heading4/i.test(pStyle)) {
        flushActiveList();
        mdBlocks.push(`#### ${trimmed}`);
      } else if (unicodeCheckboxMatch) {
        if (activeListKey && activeListKey !== 'unicode-checkbox') {
          flushActiveList();
        }
        activeListKey = 'unicode-checkbox';
        const isChecked = unicodeCheckboxMatch[1] !== '☐';
        activeListItems.push(`- [${isChecked ? 'x' : ' '}] ${unicodeCheckboxMatch[2].trim()}`);
      } else if (isList) {
        const numId = /<w:numId\b[^>]*w:val="([^"]+)"/i.exec(block)?.[1] || 'default';
        const ilvl = /<w:ilvl\b[^>]*w:val="([^"]+)"/i.exec(block)?.[1] || '0';
        const listKey = `${numId}:${ilvl}`;
        if (activeListKey && activeListKey !== listKey) {
          flushActiveList();
        }
        activeListKey = listKey;
        const idx = activeListItems.length;

        let numFmt = numFmtMap.get(listKey) || '';
        if (!numFmt && numFmtMap.size === 0) {
          // Context fallback when word/numbering.xml was omitted: preserve 1..N inside Ordering questions
          const recentCtx = mdBlocks.slice(-2).join('\n');
          if (
            /\b(?:Ordering|Parsons|Sequence|Drag\s+and\s+drop|Put\s+(?:the\s+|these\s+)?(?:steps|items|events|stages)\s+in\s+(?:the\s+)?(?:right\s+|correct\s+)?order)\b/i.test(
              recentCtx,
            )
          ) {
            numFmt = 'decimal';
          }
        }

        let prefix = '- ';
        if (/^(?:upperLetter|upperAlpha)$/i.test(numFmt)) {
          prefix = `${String.fromCharCode(65 + (idx % 26))}. `;
        } else if (/^(?:lowerLetter|lowerAlpha)$/i.test(numFmt)) {
          prefix = `${String.fromCharCode(97 + (idx % 26))}. `;
        } else if (/^(?:decimal|decimalZero|ordinal)$/i.test(numFmt)) {
          prefix = `${idx + 1}. `;
        }
        const cleanedListBody = trimmed
          .replace(/^☐\s+/, '[ ] ')
          .replace(/^[☑☒]\s+/, '[x] ');
        activeListItems.push(`${prefix}${cleanedListBody}`);
      } else {
        flushActiveList();
        mdBlocks.push(trimmed);
      }
    }
  }

  flushActiveList();

  return mdBlocks.length > 0
    ? mdBlocks.join('\n\n')
    : `# ${String(fallbackTitle || 'Uploaded Document').replace(/\.docx$/i, '')}\n`;
}

async function extractZipEntryText(bytes, view, ptr, decoder) {
  const compressionMethod = view.getUint16(ptr + 10, true);
  const compressedSize = view.getUint32(ptr + 20, true);
  const localHeaderOffset = view.getUint32(ptr + 42, true);
  const localNameLen = view.getUint16(localHeaderOffset + 26, true);
  const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
  const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
  const slice = bytes.subarray(dataStart, dataStart + compressedSize);

  if (compressionMethod === 0) {
    return decoder.decode(slice);
  }
  if (compressionMethod === 8 && typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(slice);
    writer.close();
    const outBuf = await new Response(ds.readable).arrayBuffer();
    return decoder.decode(new Uint8Array(outBuf));
  }
  return null;
}

export async function extractDocxToMarkdown(arrayBuffer, fallbackTitle) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error(
      'Could not read .docx archive structure. Please export as Markdown (.md) or Plain Text (.txt).',
    );
  }

  const cdEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  let ptr = cdOffset;
  let docXmlText = null;
  let numberingXmlText = '';
  let relsXmlText = '';
  const decoder = new TextDecoder('utf-8');

  for (let e = 0; e < cdEntries; e++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const fileNameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const entryName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + fileNameLen));

    if (entryName === 'word/document.xml') {
      docXmlText = await extractZipEntryText(bytes, view, ptr, decoder);
    } else if (entryName === 'word/numbering.xml') {
      numberingXmlText = (await extractZipEntryText(bytes, view, ptr, decoder)) || '';
    } else if (entryName === 'word/_rels/document.xml.rels') {
      relsXmlText = (await extractZipEntryText(bytes, view, ptr, decoder)) || '';
    }
    ptr += 46 + fileNameLen + extraLen + commentLen;
  }

  if (!docXmlText) {
    throw new Error('Could not extract word/document.xml from .docx file.');
  }

  return docxXmlToCleanMarkdown(docXmlText, fallbackTitle, numberingXmlText, relsXmlText);
}
