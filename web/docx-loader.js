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

export function htmlToCleanMarkdown(html) {
  let doc = null;
  if (typeof DOMParser !== 'undefined') {
    doc = new DOMParser().parseFromString(html, 'text/html');
  }
  if (!doc) {
    // Lightweight Node-safe fallback when DOMParser is absent in headless tests
    return String(html || '')
      .replace(/<img\b[^>]*>/gi, (imgTag) => {
        const alt = imgTag.match(/\balt=["']([^"']*)["']/i)?.[1]?.trim() || '';
        const src = imgTag.match(/\bsrc=["']([^"']+)["']/i)?.[1]?.trim() || '';
        if (src && /^https?:\/\//i.test(src)) return `![${alt}](${src})`;
        return alt ? `[Image: ${alt}]` : '';
      })
      .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, txt) => {
        const cleanTxt = txt.replace(/<[^>]+>/g, '').trim() || href;
        return /^https?:\/\//i.test(href) ? `[${cleanTxt}](${href})` : cleanTxt;
      })
      .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, '**$1**')
      .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, '*$1*')
      .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
      .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
      .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
      .replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_, listHtml) => {
        const items = Array.from(listHtml.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi))
          .map((m, i) => `${i + 1}. ${m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()}`)
          .filter((s) => !/^\d+\.\s*$/.test(s));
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
      .replace(/&gt;/g, '>')
      .replace(/&lt;/g, '<')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&amp;/g, '&')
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
        const items = liNodes
          .map((li, idx) => {
            const txt = walk(li).replace(/\s+/g, ' ').trim();
            if (!txt) return '';
            return tag === 'ol' ? `${idx + 1}. ${txt}` : `- ${txt}`;
          })
          .filter(Boolean);
        return items.length > 0 ? `\n\n${items.join('\n')}\n\n` : '';
      }
    }

    const childrenText = Array.from(node.childNodes).map(walk).join('');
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
    if (tag === 'h4') return `\n#### ${childrenText.trim()}\n`;
    if (tag === 'strong' || tag === 'b') return childrenText.trim() ? `**${childrenText.trim()}**` : '';
    if (tag === 'em' || tag === 'i') return childrenText.trim() ? `*${childrenText.trim()}*` : '';
    if (tag === 'code') return childrenText.trim() ? `\`${childrenText.trim()}\`` : '';
    if (tag === 'li') return `\n- ${childrenText.trim()}\n`;
    if (tag === 'p' || tag === 'div') return `\n${childrenText.trim()}\n`;
    if (tag === 'br') return '\n';
    return childrenText;
  }

  lines.push(walk(doc.body));
  return lines
    .join('\n')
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

function extractRunsTextFromParagraphXml(pXml, preserveInlineBold = true) {
  const runRegex = /<w:r(?:\s[^>]*)?>([\s\S]*?)<\/w:r>/g;
  const segments = [];
  let rMatch;
  while ((rMatch = runRegex.exec(pXml)) !== null) {
    const rBody = rMatch[1];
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
 * preserving headings/lists (`<w:p>`), inline bold (`<w:b/>`), AND Word tables (`<w:tbl>`)
 * so CMU OLI Tokamak Google Docs exports (`| CustomElement | MCQ |`) and analytic rubrics stay intact.
 */
export function docxXmlToCleanMarkdown(xmlText, fallbackTitle = 'Uploaded Document') {
  const bodyMatch = /<w:body(?:\s[^>]*)?>([\s\S]*?)<\/w:body>/.exec(String(xmlText || ''));
  const bodyXml = bodyMatch ? bodyMatch[1] : String(xmlText || '');

  // Tokenize top-level <w:tbl>...</w:tbl> and <w:p>...</w:p> blocks in document order
  const blockRegex = /<w:tbl(?:\s[^>]*)?>[\s\S]*?<\/w:tbl>|<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g;
  const mdBlocks = [];
  let blockMatch;

  while ((blockMatch = blockRegex.exec(bodyXml)) !== null) {
    const block = blockMatch[0];
    if (block.startsWith('<w:tbl')) {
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
            const pText = extractRunsTextFromParagraphXml(pMatch[0], false);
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
      const isHeading = /Heading[123]|Title/i.test(pStyle);
      const trimmed = extractRunsTextFromParagraphXml(block, !isHeading);
      if (!trimmed) continue;
      const isList = /<w:numPr[\s>]/.test(block);

      if (/Heading1|Title/i.test(pStyle)) {
        mdBlocks.push(`# ${trimmed}`);
      } else if (/Heading2/i.test(pStyle)) {
        mdBlocks.push(`## ${trimmed}`);
      } else if (/Heading3/i.test(pStyle)) {
        mdBlocks.push(`### ${trimmed}`);
      } else if (isList) {
        mdBlocks.push(`- ${trimmed}`);
      } else {
        mdBlocks.push(trimmed);
      }
    }
  }

  return mdBlocks.length > 0
    ? mdBlocks.join('\n\n')
    : `# ${String(fallbackTitle || 'Uploaded Document').replace(/\.docx$/i, '')}\n`;
}

async function extractDocxToMarkdown(arrayBuffer, fallbackTitle) {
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
  let docXmlBytes = null;
  const decoder = new TextDecoder('utf-8');

  for (let e = 0; e < cdEntries; e++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const compressionMethod = view.getUint16(ptr + 10, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const fileNameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);
    const entryName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + fileNameLen));

    if (entryName === 'word/document.xml') {
      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const slice = bytes.subarray(dataStart, dataStart + compressedSize);

      if (compressionMethod === 0) {
        docXmlBytes = slice;
      } else if (compressionMethod === 8 && typeof DecompressionStream !== 'undefined') {
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(slice);
        writer.close();
        const outBuf = await new Response(ds.readable).arrayBuffer();
        docXmlBytes = new Uint8Array(outBuf);
      }
      break;
    }
    ptr += 46 + fileNameLen + extraLen + commentLen;
  }

  if (!docXmlBytes) {
    throw new Error('Could not extract word/document.xml from .docx file.');
  }

  const xmlText = decoder.decode(docXmlBytes);
  return docxXmlToCleanMarkdown(xmlText, fallbackTitle);
}
