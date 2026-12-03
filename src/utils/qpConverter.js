import JSZip from 'jszip';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const M_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
const WP_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PIC_NS = 'http://schemas.openxmlformats.org/drawingml/2006/picture';

// Comprehensive HTML / XML entity decoder for Word (.docx) generation
export function decodeHtmlEntities(str) {
  if (!str) return '';
  let s = String(str);

  const entityMap = {
    '&lsquo;': '‘',
    '&rsquo;': '’',
    '&ldquo;': '“',
    '&rdquo;': '”',
    '&sbquo;': '‚',
    '&bdquo;': '„',
    '&apos;': "'",
    '&quot;': '"',
    '&#39;': "'",
    '&#34;': '"',
    '&nbsp;': ' ',
    '&ndash;': '–',
    '&mdash;': '—',
    '&hellip;': '…',
    '&prime;': '′',
    '&Prime;': '″',
    '&bull;': '•',
    '&middot;': '·',
    '&deg;': '°',
    '&ordm;': '°',
    '&plusmn;': '±',
    '&times;': '×',
    '&divide;': '÷',
    '&ne;': '≠',
    '&le;': '≤',
    '&ge;': '≥',
    '&asymp;': '≈',
    '&infin;': '∞',
    '&copy;': '©',
    '&reg;': '®',
    '&trade;': '™',
    '&micro;': 'µ',
    '&sect;': '§',
    '&para;': '¶',
    '&euro;': '€',
    '&pound;': '£',
    '&yen;': '¥',
    '&cent;': '¢',
    '&alpha;': 'α',
    '&beta;': 'β',
    '&gamma;': 'γ',
    '&delta;': 'δ',
    '&epsilon;': 'ε',
    '&zeta;': 'ζ',
    '&eta;': 'η',
    '&theta;': 'θ',
    '&iota;': 'ι',
    '&kappa;': 'κ',
    '&lambda;': 'λ',
    '&mu;': 'μ',
    '&nu;': 'ν',
    '&xi;': 'ξ',
    '&omicron;': 'ο',
    '&pi;': 'π',
    '&rho;': 'ρ',
    '&sigma;': 'σ',
    '&tau;': 'τ',
    '&upsilon;': 'υ',
    '&phi;': 'φ',
    '&chi;': 'χ',
    '&psi;': 'ψ',
    '&omega;': 'ω',
    '&Delta;': 'Δ',
    '&Theta;': 'Θ',
    '&Lambda;': 'Λ',
    '&Sigma;': 'Σ',
    '&Omega;': 'Ω',
    '&lt;': '<',
    '&gt;': '>',
    '&amp;': '&'
  };

  const decodeOnce = (text) => {
    return text.replace(/&[a-zA-Z0-9#]+;/g, (entity) => {
      const lower = entity.toLowerCase();
      if (entityMap[entity] !== undefined) return entityMap[entity];
      if (entityMap[lower] !== undefined) return entityMap[lower];
      const decMatch = entity.match(/^&#(\d+);$/);
      if (decMatch) {
        try {
          return String.fromCodePoint(Number(decMatch[1]));
        } catch (e) {
          return entity;
        }
      }
      const hexMatch = entity.match(/^&#x([0-9a-fA-F]+);$/);
      if (hexMatch) {
        try {
          return String.fromCodePoint(parseInt(hexMatch[1], 16));
        } catch (e) {
          return entity;
        }
      }
      return entity;
    });
  };

  s = decodeOnce(s);
  // In case of double-encoded entities like &amp;lsquo; -> &lsquo; -> ‘
  if (/&[a-zA-Z0-9#]+;/.test(s)) {
    s = decodeOnce(s);
  }

  // Browser DOM decoding as safety net for any exotic entities
  if (typeof document !== 'undefined' && s.includes('&')) {
    try {
      const textarea = document.createElement('textarea');
      textarea.innerHTML = s;
      s = textarea.value;
    } catch (e) {}
  }

  return s;
}

function norm(s) {
  return (s || '').replace(/\s+/g, ' ').toLowerCase().trim();
}

function getParaText(p) {
  const texts = [];
  const rs = p.getElementsByTagNameNS(W_NS, 'r');
  for (const r of rs) {
    if (r.parentNode !== p) continue;
    const ts = r.getElementsByTagNameNS(W_NS, 't');
    for (const t of ts) {
      if (t.parentNode !== r) continue;
      if (t.textContent) texts.push(t.textContent);
    }
  }
  return texts.join('').trim();
}

function setRunFont(rPr, font = 'Century Schoolbook', sizePt = 12) {
  const szHalf = String(sizePt * 2);
  const doc = rPr.ownerDocument;
  let rFonts = null;
  for (const child of rPr.children) {
    if (child.localName === 'rFonts' && child.namespaceURI === W_NS) {
      rFonts = child;
      break;
    }
  }
  if (!rFonts) {
    rFonts = doc.createElementNS(W_NS, 'rFonts');
    rPr.insertBefore(rFonts, rPr.firstChild);
  }
  rFonts.setAttributeNS(W_NS, 'w:ascii', font);
  rFonts.setAttributeNS(W_NS, 'w:hAnsi', font);
  rFonts.setAttributeNS(W_NS, 'w:cs', font);
  let sz = null;
  for (const child of rPr.children) {
    if (child.localName === 'sz' && child.namespaceURI === W_NS && child.parentNode === rPr) {
      sz = child;
      break;
    }
  }
  if (!sz) {
    sz = doc.createElementNS(W_NS, 'sz');
    rPr.appendChild(sz);
  }
  sz.setAttributeNS(W_NS, 'w:val', szHalf);
  let szCs = null;
  for (const child of rPr.children) {
    if (child.localName === 'szCs' && child.namespaceURI === W_NS && child.parentNode === rPr) {
      szCs = child;
      break;
    }
  }
  if (!szCs) {
    szCs = doc.createElementNS(W_NS, 'szCs');
    rPr.appendChild(szCs);
  }
  szCs.setAttributeNS(W_NS, 'w:val', szHalf);
}

function applyFontToDoc(doc, font = 'Century Schoolbook', sizePt = 12) {
  const allRPr = doc.getElementsByTagNameNS(W_NS, 'rPr');
  for (let i = 0; i < allRPr.length; i++) {
    const rPr = allRPr[i];
    let sz = null;
    for (const child of rPr.children) {
      if (child.localName === 'sz' && child.namespaceURI === W_NS) { sz = child; break; }
    }
    const currentSzVal = sz ? Number(sz.getAttributeNS(W_NS, 'w:val')) : 0;
    if (currentSzVal >= 28) {
      setRunFont(rPr, font, currentSzVal / 2);
    } else if (currentSzVal === 22) {
      setRunFont(rPr, font, 11);
    } else {
      setRunFont(rPr, font, sizePt);
    }
  }
  const allR = doc.getElementsByTagNameNS(W_NS, 'r');
  for (let i = 0; i < allR.length; i++) {
    const r = allR[i];
    let hasRPr = false;
    for (const child of r.children) {
      if (child.localName === 'rPr' && child.namespaceURI === W_NS) {
        hasRPr = true;
        break;
      }
    }
    if (!hasRPr) {
      const rPr = doc.createElementNS(W_NS, 'rPr');
      r.insertBefore(rPr, r.firstChild);
      setRunFont(rPr, font, sizePt);
    }
  }
}

function setParaText(p, text, font = 'Century Schoolbook', sizePt = 12, bold = false, center = false) {
  const doc = p.ownerDocument;
  const existing = [];
  for (const child of p.children) {
    if (child.localName === 'r' && child.namespaceURI === W_NS) existing.push(child);
    if (child.localName === 'sdt' && child.namespaceURI === W_NS) existing.push(child);
  }
  existing.forEach(c => c.remove());
  let pPr = null;
  for (const child of p.children) {
    if (child.localName === 'pPr' && child.namespaceURI === W_NS) { pPr = child; break; }
  }
  if (!pPr) {
    pPr = doc.createElementNS(W_NS, 'pPr');
    p.insertBefore(pPr, p.firstChild);
  }
  if (center) {
    // Remove any left / right indents that skew centering
    const inds = [];
    for (const child of pPr.children) {
      if (child.localName === 'ind' && child.namespaceURI === W_NS) inds.push(child);
    }
    inds.forEach(c => c.remove());

    let jc = null;
    for (const child of pPr.children) {
      if (child.localName === 'jc' && child.namespaceURI === W_NS) { jc = child; break; }
    }
    if (!jc) {
      jc = doc.createElementNS(W_NS, 'jc');
      pPr.appendChild(jc);
    }
    jc.setAttributeNS(W_NS, 'w:val', 'center');
  }
  const r = doc.createElementNS(W_NS, 'r');
  const rPr = doc.createElementNS(W_NS, 'rPr');
  setRunFont(rPr, font, sizePt);
  if (bold) {
    const b = doc.createElementNS(W_NS, 'b');
    rPr.appendChild(b);
  }
  r.appendChild(rPr);
  const decodedText = decodeHtmlEntities(text);
  const lines = String(decodedText ?? '').split('\n');
  for (let li = 0; li < lines.length; li++) {
    if (li > 0) {
      r.appendChild(doc.createElementNS(W_NS, 'br'));
    }
    const t = doc.createElementNS(W_NS, 't');
    t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    t.textContent = lines[li];
    r.appendChild(t);
  }
  p.appendChild(r);
}

function setCellVAlign(cell, vAlign = 'center') {
  const doc = cell.ownerDocument;
  let tcPr = null;
  for (const child of cell.children) {
    if (child.localName === 'tcPr' && child.namespaceURI === W_NS) { tcPr = child; break; }
  }
  if (!tcPr) {
    tcPr = doc.createElementNS(W_NS, 'tcPr');
    cell.insertBefore(tcPr, cell.firstChild);
  }
  let vAlignEl = null;
  for (const child of tcPr.children) {
    if (child.localName === 'vAlign' && child.namespaceURI === W_NS) { vAlignEl = child; break; }
  }
  if (!vAlignEl) {
    vAlignEl = doc.createElementNS(W_NS, 'vAlign');
    tcPr.appendChild(vAlignEl);
  }
  vAlignEl.setAttributeNS(W_NS, 'w:val', vAlign);
}

function setCellPlain(cell, text, font = 'Century Schoolbook', sizePt = 12, center = false, bold = false, vAlign = 'top', align = null) {
  const doc = cell.ownerDocument;
  setCellVAlign(cell, vAlign);
  const allPs = [];
  for (const child of cell.children) {
    if (child.localName === 'p' && child.namespaceURI === W_NS) allPs.push(child);
  }
  if (allPs.length === 0) return;
  for (const p of allPs) {
    const existingRs = [];
    for (const child of p.children) {
      if (child.localName === 'r' && child.namespaceURI === W_NS) existingRs.push(child);
    }
    existingRs.forEach(r => r.remove());
  }
  const p = allPs[0];
  for (let i = allPs.length - 1; i >= 1; i--) {
    allPs[i].remove();
  }
  let pPr = null;
  for (const child of p.children) {
    if (child.localName === 'pPr' && child.namespaceURI === W_NS) { pPr = child; break; }
  }
  if (!pPr) {
    pPr = doc.createElementNS(W_NS, 'pPr');
    p.insertBefore(pPr, p.firstChild);
  }
  let jc = null;
  for (const child of pPr.children) {
    if (child.localName === 'jc' && child.namespaceURI === W_NS) { jc = child; break; }
  }
  if (!jc) {
    jc = doc.createElementNS(W_NS, 'jc');
    pPr.appendChild(jc);
  }
  const chosenAlign = align ? align : (center ? 'center' : 'left');
  jc.setAttributeNS(W_NS, 'w:val', chosenAlign);

  const r = doc.createElementNS(W_NS, 'r');
  const rPr = doc.createElementNS(W_NS, 'rPr');
  setRunFont(rPr, font, sizePt);
  if (bold) {
    const b = doc.createElementNS(W_NS, 'b');
    rPr.appendChild(b);
  }
  r.appendChild(rPr);
  const decodedText = decodeHtmlEntities(text);
  const lines = String(decodedText ?? '').split('\n');
  for (let li = 0; li < lines.length; li++) {
    if (li > 0) {
      r.appendChild(doc.createElementNS(W_NS, 'br'));
    }
    const t = doc.createElementNS(W_NS, 't');
    t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    t.textContent = lines[li];
    r.appendChild(t);
  }
  p.appendChild(r);
}

// Format questions column cell: data paragraphs justified (both), and (OR) paragraphs centered
function formatQuestionCellJustified(cell) {
  const doc = cell.ownerDocument;
  setCellVAlign(cell, 'top');

  const allPs = [];
  const findPs = (node) => {
    for (const child of node.children) {
      if (child.localName === 'p' && child.namespaceURI === W_NS) {
        allPs.push(child);
      }
      if (child.localName !== 'p') {
        findPs(child);
      }
    }
  };
  findPs(cell);

  for (const p of allPs) {
    let pPr = null;
    for (const child of p.children) {
      if (child.localName === 'pPr' && child.namespaceURI === W_NS) { pPr = child; break; }
    }
    if (!pPr) {
      pPr = doc.createElementNS(W_NS, 'pPr');
      p.insertBefore(pPr, p.firstChild);
    }

    const pText = p.textContent.trim();
    const isOr = /^(\(OR\)|\[OR\]|OR|\(\s*OR\s*\))$/i.test(pText);

    // Strip indents that skew alignment
    const inds = [];
    for (const child of pPr.children) {
      if (child.localName === 'ind' && child.namespaceURI === W_NS) inds.push(child);
    }
    inds.forEach(c => c.remove());

    let jc = null;
    for (const child of pPr.children) {
      if (child.localName === 'jc' && child.namespaceURI === W_NS) { jc = child; break; }
    }
    if (!jc) {
      jc = doc.createElementNS(W_NS, 'jc');
      pPr.appendChild(jc);
    }

    if (isOr) {
      jc.setAttributeNS(W_NS, 'w:val', 'center');
      // Ensure bold Century Schoolbook for (OR)
      const runs = getChildElements(p, 'r');
      for (const r of runs) {
        let rPr = null;
        for (const child of r.children) {
          if (child.localName === 'rPr' && child.namespaceURI === W_NS) { rPr = child; break; }
        }
        if (!rPr) {
          rPr = doc.createElementNS(W_NS, 'rPr');
          r.insertBefore(rPr, r.firstChild);
        }
        setRunFont(rPr, 'Century Schoolbook', 12);
        let b = null;
        for (const child of rPr.children) {
          if (child.localName === 'b' && child.namespaceURI === W_NS) { b = child; break; }
        }
        if (!b) {
          b = doc.createElementNS(W_NS, 'b');
          rPr.appendChild(b);
        }
      }
    } else {
      // Questions column table data MUST be justified
      jc.setAttributeNS(W_NS, 'w:val', 'both');

      // Decode any leftover HTML entities in runs (e.g. from rich content transfer)
      const runs = getChildElements(p, 'r');
      for (const r of runs) {
        for (const t of getChildElements(r, 't')) {
          if (t.textContent && t.textContent.includes('&')) {
            t.textContent = decodeHtmlEntities(t.textContent);
          }
        }
      }
    }
  }
}

// Parse matrix rows & cols supporting \\, \cr, \ and newlines
function parseMatrixRows(body) {
  if (!body) return [];
  const norm = body.trim()
    .replace(/\\\\/g, ' __ROW__ ')
    .replace(/\\cr/g, ' __ROW__ ')
    .replace(/(^|[^\\])\\(?!\\|[a-zA-Z0-9])/g, '$1 __ROW__ ')
    .replace(/\r?\n/g, ' __ROW__ ');
  return norm
    .split('__ROW__')
    .map(r => r.trim())
    .filter(Boolean)
    .map(r => r.split('&').map(c => c.trim()));
}

// Build native Word OMML (<m:oMath>) equation matrix
function createOmmlMatrix(doc, envType, rows, prefix = '', suffix = '') {
  const oMath = doc.createElementNS(M_NS, 'm:oMath');

  if (prefix && prefix.trim()) {
    const mr = doc.createElementNS(M_NS, 'm:r');
    const mt = doc.createElementNS(M_NS, 'm:t');
    mt.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    mt.textContent = prefix;
    mr.appendChild(mt);
    oMath.appendChild(mr);
  }

  const d = doc.createElementNS(M_NS, 'm:d');
  const dPr = doc.createElementNS(M_NS, 'm:dPr');

  let begChar = '[';
  let endChar = ']';
  const uType = (envType || 'BMATRIX').toUpperCase();
  if (uType === 'PMATRIX') { begChar = '('; endChar = ')'; }
  else if (uType === 'VMATRIX') { begChar = '|'; endChar = '|'; }
  else if (uType === 'VVMATRIX' || uType === 'NORM') { begChar = '‖'; endChar = '‖'; }
  else if (uType === 'CASES') { begChar = '{'; endChar = ''; }
  else if (uType === 'MATRIX') { begChar = ''; endChar = ''; }

  if (begChar) {
    const beg = doc.createElementNS(M_NS, 'm:begChr');
    beg.setAttributeNS(M_NS, 'm:val', begChar);
    dPr.appendChild(beg);
  }
  if (endChar) {
    const end = doc.createElementNS(M_NS, 'm:endChr');
    end.setAttributeNS(M_NS, 'm:val', endChar);
    dPr.appendChild(end);
  }
  const grow = doc.createElementNS(M_NS, 'm:grow');
  grow.setAttributeNS(M_NS, 'm:val', '1');
  dPr.appendChild(grow);
  d.appendChild(dPr);

  const e = doc.createElementNS(M_NS, 'm:e');
  const m = doc.createElementNS(M_NS, 'm:m');

  for (const row of rows) {
    const mr = doc.createElementNS(M_NS, 'm:mr');
    for (const cellText of row) {
      const me = doc.createElementNS(M_NS, 'm:e');
      const mr2 = doc.createElementNS(M_NS, 'm:r');
      const mt2 = doc.createElementNS(M_NS, 'm:t');
      mt2.textContent = cellText.trim();
      mr2.appendChild(mt2);
      me.appendChild(mr2);
      mr.appendChild(me);
    }
    m.appendChild(mr);
  }

  e.appendChild(m);
  d.appendChild(e);
  oMath.appendChild(d);

  // Attach trailing punctuation (e.g. '.', '?', ',') inside oMath so it never wraps down to a new line
  if (suffix && suffix.trim()) {
    const mr = doc.createElementNS(M_NS, 'm:r');
    const mt = doc.createElementNS(M_NS, 'm:t');
    mt.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    mt.textContent = suffix;
    mr.appendChild(mt);
    oMath.appendChild(mr);
  }

  return oMath;
}

function createDrawingElement(doc, rId, widthEmu, heightEmu, picId = 1) {
  const p = doc.createElementNS(W_NS, 'p');
  const pPr = doc.createElementNS(W_NS, 'pPr');
  const jc = doc.createElementNS(W_NS, 'jc');
  jc.setAttributeNS(W_NS, 'w:val', 'center');
  pPr.appendChild(jc);
  p.appendChild(pPr);

  const r = doc.createElementNS(W_NS, 'r');
  const drawing = doc.createElementNS(W_NS, 'w:drawing');

  const inline = doc.createElementNS(WP_NS, 'wp:inline');
  inline.setAttribute('distT', '0');
  inline.setAttribute('distB', '0');
  inline.setAttribute('distL', '0');
  inline.setAttribute('distR', '0');

  const extent = doc.createElementNS(WP_NS, 'wp:extent');
  extent.setAttribute('cx', String(widthEmu));
  extent.setAttribute('cy', String(heightEmu));
  inline.appendChild(extent);

  const effectExtent = doc.createElementNS(WP_NS, 'wp:effectExtent');
  effectExtent.setAttribute('l', '0');
  effectExtent.setAttribute('t', '0');
  effectExtent.setAttribute('r', '0');
  effectExtent.setAttribute('b', '0');
  inline.appendChild(effectExtent);

  const docPr = doc.createElementNS(WP_NS, 'wp:docPr');
  docPr.setAttribute('id', String(picId));
  docPr.setAttribute('name', `Picture ${picId}`);
  inline.appendChild(docPr);

  const cNvGraphicFramePr = doc.createElementNS(WP_NS, 'wp:cNvGraphicFramePr');
  const graphicFrameLocks = doc.createElementNS(A_NS, 'a:graphicFrameLocks');
  graphicFrameLocks.setAttribute('noChangeAspect', '1');
  cNvGraphicFramePr.appendChild(graphicFrameLocks);
  inline.appendChild(cNvGraphicFramePr);

  const graphic = doc.createElementNS(A_NS, 'a:graphic');
  const graphicData = doc.createElementNS(A_NS, 'a:graphicData');
  graphicData.setAttribute('uri', 'http://schemas.openxmlformats.org/drawingml/2006/picture');

  const pic = doc.createElementNS(PIC_NS, 'pic:pic');

  const nvPicPr = doc.createElementNS(PIC_NS, 'pic:nvPicPr');
  const cNvPr = doc.createElementNS(PIC_NS, 'pic:cNvPr');
  cNvPr.setAttribute('id', String(picId));
  cNvPr.setAttribute('name', `Picture ${picId}`);
  nvPicPr.appendChild(cNvPr);
  const cNvPicPr = doc.createElementNS(PIC_NS, 'pic:cNvPicPr');
  nvPicPr.appendChild(cNvPicPr);
  pic.appendChild(nvPicPr);

  const blipFill = doc.createElementNS(PIC_NS, 'pic:blipFill');
  const blip = doc.createElementNS(A_NS, 'a:blip');
  blip.setAttributeNS(R_NS, 'r:embed', rId);
  blip.setAttribute('cstate', 'print');
  blipFill.appendChild(blip);
  const stretch = doc.createElementNS(A_NS, 'a:stretch');
  const fillRect = doc.createElementNS(A_NS, 'a:fillRect');
  stretch.appendChild(fillRect);
  blipFill.appendChild(stretch);
  pic.appendChild(blipFill);

  const spPr = doc.createElementNS(PIC_NS, 'pic:spPr');
  const xfrm = doc.createElementNS(A_NS, 'a:xfrm');
  const off = doc.createElementNS(A_NS, 'a:off');
  off.setAttribute('x', '0');
  off.setAttribute('y', '0');
  xfrm.appendChild(off);
  const ext = doc.createElementNS(A_NS, 'a:ext');
  ext.setAttribute('cx', String(widthEmu));
  ext.setAttribute('cy', String(heightEmu));
  xfrm.appendChild(ext);
  spPr.appendChild(xfrm);

  const prstGeom = doc.createElementNS(A_NS, 'a:prstGeom');
  prstGeom.setAttribute('prst', 'rect');
  const avLst = doc.createElementNS(A_NS, 'a:avLst');
  prstGeom.appendChild(avLst);
  spPr.appendChild(prstGeom);

  pic.appendChild(spPr);
  graphicData.appendChild(pic);
  graphic.appendChild(graphicData);
  inline.appendChild(graphic);
  drawing.appendChild(inline);
  r.appendChild(drawing);
  p.appendChild(r);

  return p;
}

/**
 * Heal corrupted image URIs where "data:image/<type>" was stripped leaving src=";base64,..."
 */
export function healCorruptedBase64Html(html) {
  if (!html || typeof html !== "string") return html || "";
  if (!html.includes(";base64,")) return html;
  return html.replace(/(src=["'])\s*;base64,([A-Za-z0-9+/=\s]+)/gi, (_m, prefix, b64) => {
    const head = b64.trim().slice(0, 8);
    let mime = "image/png";
    if (head.startsWith("/9j/")) mime = "image/jpeg";
    else if (head.startsWith("R0lGOD")) mime = "image/gif";
    else if (head.startsWith("UklGR")) mime = "image/webp";
    return `${prefix}data:${mime};base64,${b64}`;
  });
}

async function embedImageInDocx(doc, rawSrc, zipContext) {
  if (!rawSrc || !zipContext || !zipContext.tgtZip) return null;
  const { tgtZip, tgtRels, nextRId, imgCounter } = zipContext;

  let imgSrc = decodeHtmlEntities(String(rawSrc || '').trim());

  // Heal missing "data:image/..." prefix if ";base64," is bare
  if (/^;base64,/i.test(imgSrc)) {
    const b64Head = imgSrc.slice(8, 16);
    const mime = b64Head.startsWith('/9j/') ? 'image/jpeg' : b64Head.startsWith('R0lGOD') ? 'image/gif' : 'image/png';
    imgSrc = `data:${mime}${imgSrc}`;
  }

  // Normalize any spaced data URI e.g. "data: image/png; base64, " -> "data:image/png;base64,"
  if (/^data:\s*image/i.test(imgSrc)) {
    imgSrc = imgSrc.replace(/^data:\s*image\/([a-zA-Z0-9+.-]+)\s*;\s*base64\s*,\s*/i, 'data:image/$1;base64,');
  }

  let imgBuffer = null;
  let ext = 'png';

  if (/^data:image\//i.test(imgSrc)) {
    const commaIdx = imgSrc.indexOf(',');
    if (commaIdx === -1) return null;
    const meta = imgSrc.substring(0, commaIdx).toLowerCase();
    let base64 = imgSrc.substring(commaIdx + 1).replace(/\s+/g, '');

    if (meta.includes('jpeg') || meta.includes('jpg')) ext = 'jpeg';
    else if (meta.includes('gif')) ext = 'gif';
    else if (meta.includes('webp') && typeof document !== 'undefined') {
      try {
        const img = new Image();
        img.src = imgSrc;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const pngUrl = canvas.toDataURL('image/png');
        const cIdx = pngUrl.indexOf(',');
        base64 = pngUrl.substring(cIdx + 1).replace(/\s+/g, '');
        ext = 'png';
      } catch (e) {
        ext = 'png';
      }
    } else {
      ext = 'png';
    }

    try {
      base64 = base64.replace(/-/g, '+').replace(/_/g, '/');
      while (base64.length % 4 !== 0) base64 += '=';
      if (typeof Buffer !== 'undefined') {
        const buf = Buffer.from(base64, 'base64');
        imgBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      } else if (typeof atob !== 'undefined') {
        const bin = atob(base64);
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        imgBuffer = u8.buffer;
      }
    } catch (e) {
      console.warn('[Docx] Failed to decode base64 image data:', e);
      return null;
    }
  } else if (/^https?:\/\//i.test(imgSrc)) {
    try {
      const resp = await fetch(imgSrc);
      imgBuffer = await resp.arrayBuffer();
      const lower = imgSrc.toLowerCase();
      if (lower.includes('.jpg') || lower.includes('.jpeg')) ext = 'jpeg';
      else if (lower.includes('.gif')) ext = 'gif';
      else ext = 'png';
    } catch (e) {
      console.warn('[Docx] Failed to fetch image URL:', imgSrc, e);
      return null;
    }
  }

  if (!imgBuffer || imgBuffer.byteLength === 0) return null;

  const picId = imgCounter.current++;
  const fileName = `image_${picId}.${ext}`;
  tgtZip.file(`word/media/${fileName}`, imgBuffer);

  const rId = `rId${nextRId.current++}`;
  tgtRels.push({
    id: rId,
    type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
    target: `media/${fileName}`
  });

  // Calculate natural dimensions from PNG / JPEG
  let wPx = 0, hPx = 0;
  const u8 = new Uint8Array(imgBuffer);
  if (u8.length >= 24 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47) {
    const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    wPx = view.getUint32(16, false);
    hPx = view.getUint32(20, false);
  } else if (u8.length >= 4 && u8[0] === 0xFF && u8[1] === 0xD8) {
    let offset = 2;
    while (offset < u8.length) {
      if (u8[offset] !== 0xFF) { offset++; continue; }
      const marker = u8[offset + 1];
      if (marker === 0xC0 || marker === 0xC2) {
        hPx = (u8[offset + 5] << 8) | u8[offset + 6];
        wPx = (u8[offset + 7] << 8) | u8[offset + 8];
        break;
      }
      const len = (u8[offset + 2] << 8) | u8[offset + 3];
      offset += 2 + len;
    }
  }

  // Scale dimensions to fit Word question table column
  // Max width: 3.2 inches = 2,926,080 EMUs; Max height: 2.4 inches = 2,194,560 EMUs
  const maxW_Emu = 2926080;
  const maxH_Emu = 2194560;
  let cx = maxW_Emu;
  let cy = Math.round(maxW_Emu * 0.75);

  if (wPx > 0 && hPx > 0) {
    let rawCx = wPx * 9525;
    let rawCy = hPx * 9525;
    if (rawCx > maxW_Emu) {
      const scale = maxW_Emu / rawCx;
      rawCx = maxW_Emu;
      rawCy = Math.round(rawCy * scale);
    }
    if (rawCy > maxH_Emu) {
      const scale = maxH_Emu / rawCy;
      rawCy = maxH_Emu;
      rawCx = Math.round(rawCx * scale);
    }
    cx = rawCx;
    cy = rawCy;
  }

  return createDrawingElement(doc, rId, cx, cy, picId);
}

// Plain question cell setter: each line is justified, or centered if (OR); native OMML matrix support & image embedding
async function setQuestionCellPlain(cell, text, font = 'Century Schoolbook', sizePt = 12, zipContext = null) {
  const doc = cell.ownerDocument;
  setCellVAlign(cell, 'top');

  const allPs = [];
  for (const child of cell.children) {
    if (child.localName === 'p' && child.namespaceURI === W_NS) allPs.push(child);
  }
  allPs.forEach(p => p.remove());

  // Ensure any raw LaTeX / HTML is cleanly formatted
  const formattedText = stripHtmlToText(text);

  // Split into alternating segments of regular text and embedded image tokens
  const segments = String(formattedText ?? '').split(/(__EMBED_IMAGE__[\s\S]*?__END_EMBED_IMAGE__)/g);

  for (const segment of segments) {
    if (!segment) continue;

    // Check for embedded diagram / image tokens
    const imgMatch = segment.match(/__EMBED_IMAGE__([\s\S]*?)__END_EMBED_IMAGE__/);
    if (imgMatch) {
      if (zipContext && zipContext.tgtZip) {
        const imgSrc = imgMatch[1].trim();
        const picNode = await embedImageInDocx(doc, imgSrc, zipContext);
        if (picNode) {
          cell.appendChild(picNode);
          continue;
        }
      }
      // Fallback placeholder paragraph if embedding could not produce a picture node
      const fallbackP = doc.createElementNS(W_NS, 'p');
      const pPr = doc.createElementNS(W_NS, 'pPr');
      const jc = doc.createElementNS(W_NS, 'jc');
      jc.setAttributeNS(W_NS, 'w:val', 'center');
      pPr.appendChild(jc);
      fallbackP.appendChild(pPr);
      const r = doc.createElementNS(W_NS, 'r');
      const rPr = doc.createElementNS(W_NS, 'rPr');
      setRunFont(rPr, font, sizePt);
      r.appendChild(rPr);
      const t = doc.createElementNS(W_NS, 't');
      t.textContent = '[Diagram / Image Included]';
      r.appendChild(t);
      fallbackP.appendChild(r);
      cell.appendChild(fallbackP);
      continue;
    }

    const decodedText = decodeHtmlEntities(segment);
    const rawLines = decodedText.split(/\r?\n/);
    
    // Pre-pass: merge any lines that are just punctuation into the previous line so they never appear orphaned
    const mergedLines = [];
    for (let i = 0; i < rawLines.length; i++) {
      const l = rawLines[i].trim();
      if (/^[.,;:?!]+$/.test(l) && mergedLines.length > 0) {
        mergedLines[mergedLines.length - 1] = mergedLines[mergedLines.length - 1].trimEnd() + l;
      } else {
        mergedLines.push(rawLines[i]);
      }
    }
    const lines = mergedLines.length > 0 ? mergedLines : [''];

    let hasSubpartPrefix = false;

    for (let li = 0; li < lines.length; li++) {
      let line = lines[li];
      const trimmed = line.trim();
      if (!trimmed && lines.length > 1 && li === lines.length - 1) continue;
      if (!trimmed && lines.length === 1) continue;

      const isOr = /^(\(OR\)|\[OR\]|OR|\(\s*OR\s*\))$/i.test(trimmed);

      // Detect sub-division question label at the start of the line, e.g. "(i).", "(ii).", "(i)).", "(a).", "(1)."
      const subMatch = !isOr && trimmed.match(/^(\s*\(([ivxlcdmIVXLCDM]+|[a-eA-E]|[0-9]{1,2})\)+[\.:]?)\s*([\s\S]+)$/);
      let isSubpart = false;
      let labelText = '';
      let effectiveLine = line;

      if (subMatch) {
        isSubpart = true;
        hasSubpartPrefix = true;
        const rawClean = subMatch[2].trim();
        const normClean = /^[ivxlcdm]+$/i.test(rawClean) ? rawClean.toLowerCase() : rawClean;
        labelText = `(${normClean}).`;
        effectiveLine = subMatch[3].trim();
      }

      const p = doc.createElementNS(W_NS, 'p');
      const pPr = doc.createElementNS(W_NS, 'pPr');
      p.appendChild(pPr);

      // Hanging indent for sub-division questions:
      // Tab stop at 500 dxa (25pt / 0.35in)
      // Hanging indent: first line starts at 0 (left - hanging = 0), wrapped lines start at 500 dxa
      if (isSubpart) {
        const tabs = doc.createElementNS(W_NS, 'tabs');
        const tab = doc.createElementNS(W_NS, 'tab');
        tab.setAttributeNS(W_NS, 'w:val', 'left');
        tab.setAttributeNS(W_NS, 'w:pos', '500');
        tabs.appendChild(tab);
        pPr.appendChild(tabs);

        const ind = doc.createElementNS(W_NS, 'ind');
        ind.setAttributeNS(W_NS, 'w:left', '500');
        ind.setAttributeNS(W_NS, 'w:hanging', '500');
        pPr.appendChild(ind);
      } else if (hasSubpartPrefix && !isOr) {
        // Subsequent continuation lines of the same subpart paragraph block
        const ind = doc.createElementNS(W_NS, 'ind');
        ind.setAttributeNS(W_NS, 'w:left', '500');
        pPr.appendChild(ind);
      }

      const jc = doc.createElementNS(W_NS, 'jc');
      jc.setAttributeNS(W_NS, 'w:val', isOr ? 'center' : 'both');
      pPr.appendChild(jc);

      // If subpart, emit label run and tab run first
      if (isSubpart) {
        const rLabel = doc.createElementNS(W_NS, 'r');
        const rPrLabel = doc.createElementNS(W_NS, 'rPr');
        setRunFont(rPrLabel, font, sizePt);
        rLabel.appendChild(rPrLabel);
        const tLabel = doc.createElementNS(W_NS, 't');
        tLabel.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
        tLabel.textContent = labelText;
        rLabel.appendChild(tLabel);
        p.appendChild(rLabel);

        const rTab = doc.createElementNS(W_NS, 'r');
        const tabElem = doc.createElementNS(W_NS, 'tab');
        rTab.appendChild(tabElem);
        p.appendChild(rTab);
      }

      const matrixRegex = /__MATRIX_([A-Z]+)__([\s\S]*?)__ENDMATRIX__/g;
      if (matrixRegex.test(effectiveLine)) {
        matrixRegex.lastIndex = 0;
        let lastIdx = 0;
        let match;
        while ((match = matrixRegex.exec(effectiveLine)) !== null) {
          let textBefore = effectiveLine.substring(lastIdx, match.index);
          const envType = match[1];
          const body = match[2];
          lastIdx = matrixRegex.lastIndex;

          let prefix = '';
          const assignMatch = textBefore.match(/\b([A-Za-z0-9_']+\s*=\s*)$/);
          if (assignMatch) {
            prefix = assignMatch[1].trim();
            if (!prefix.includes(' = ') && prefix.includes('=')) {
              prefix = prefix.replace('=', ' = ');
            }
            textBefore = textBefore.substring(0, textBefore.length - assignMatch[1].length);
          }

          if (textBefore) {
            const r = doc.createElementNS(W_NS, 'r');
            const rPr = doc.createElementNS(W_NS, 'rPr');
            setRunFont(rPr, font, sizePt);
            r.appendChild(rPr);
            const t = doc.createElementNS(W_NS, 't');
            t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
            t.textContent = textBefore;
            r.appendChild(t);
            p.appendChild(r);
          }

          // Check if next characters immediately after matrix are punctuation (e.g. '.', '?', ',', ';')
          let textAfter = effectiveLine.substring(lastIdx);
          let suffix = '';
          const punctMatch = textAfter.match(/^([.,;:?!]+)([\s\S]*)$/);
          if (punctMatch) {
            suffix = punctMatch[1];
            lastIdx += suffix.length;
          }

          const rows = parseMatrixRows(body);
          if (rows.length > 0) {
            const oMath = createOmmlMatrix(doc, envType, rows, prefix, suffix);
            p.appendChild(oMath);
          }
        }

        const textAfter = effectiveLine.substring(lastIdx);
        if (textAfter) {
          const r = doc.createElementNS(W_NS, 'r');
          const rPr = doc.createElementNS(W_NS, 'rPr');
          setRunFont(rPr, font, sizePt);
          r.appendChild(rPr);
          const t = doc.createElementNS(W_NS, 't');
          t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
          t.textContent = textAfter;
          r.appendChild(t);
          p.appendChild(r);
        }

        cell.appendChild(p);
        continue;
      }

      const r = doc.createElementNS(W_NS, 'r');
      const rPr = doc.createElementNS(W_NS, 'rPr');
      setRunFont(rPr, font, sizePt);
      if (isOr) {
        const b = doc.createElementNS(W_NS, 'b');
        rPr.appendChild(b);
      }
      r.appendChild(rPr);

      const t = doc.createElementNS(W_NS, 't');
      t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
      t.textContent = effectiveLine;
      r.appendChild(t);

      p.appendChild(r);
      cell.appendChild(p);
    }
  }

  const checkPs = getChildElements(cell, 'p');
  if (checkPs.length === 0) {
    const p = doc.createElementNS(W_NS, 'p');
    const pPr = doc.createElementNS(W_NS, 'pPr');
    p.appendChild(pPr);
    const jc = doc.createElementNS(W_NS, 'jc');
    jc.setAttributeNS(W_NS, 'w:val', 'both');
    pPr.appendChild(jc);
    cell.appendChild(p);
  }
}

// ─────────────────────────────────────
//  Rich content transfer helpers
// ─────────────────────────────────────

function cellHasRealContent(cell) {
  const draws = cell.getElementsByTagNameNS(W_NS, 'drawing');
  if (draws.length > 0) return true;
  const tbls = cell.getElementsByTagNameNS(W_NS, 'tbl');
  if (tbls.length > 0) return true;
  return !!(cell.textContent || '').trim();
}

function applyFontToElement(elem, font, sizePt) {
  const rPrs = elem.getElementsByTagNameNS(W_NS, 'rPr');
  for (let i = 0; i < rPrs.length; i++) setRunFont(rPrs[i], font, sizePt);
}

async function transferCellContent(srcCell, tgtCell, sourceZip, tgtZip, srcRels, tgtRels, relRIdMap, nextRId) {
  const doc = tgtCell.ownerDocument;
  // Deep-copy all children except tcPr
  const childrenToCopy = [];
  for (const child of srcCell.children) {
    if (child.localName === 'tcPr' && child.namespaceURI === W_NS) continue;
    childrenToCopy.push(child);
  }
  // Remove existing children in target cell (except tcPr)
  const toRemove = [];
  for (const child of tgtCell.children) {
    if (child.localName === 'tcPr' && child.namespaceURI === W_NS) continue;
    toRemove.push(child);
  }
  toRemove.forEach(c => c.remove());

  // If source has nothing beyond tcPr, skip
  if (childrenToCopy.length === 0) return;

  // Find all relationship references in the source content
  const usedRIds = new Set();
  const allElems = [];
  childrenToCopy.forEach(c => collectAllDescendants(c, allElems));
  childrenToCopy.forEach(c => allElems.push(c));

  for (const el of allElems) {
    for (const attr of el.attributes) {
      if (attr.namespaceURI === R_NS && (attr.localName === 'embed' || attr.localName === 'id' || attr.localName === 'link' || attr.localName === 'href')) {
        usedRIds.add(attr.value);
      }
    }
  }

  // Build target doc relationships (copy media from source)
  for (const rId of usedRIds) {
    if (relRIdMap.has(rId)) continue; // already mapped
    const srcRel = srcRels[rId];
    if (!srcRel) continue;
    // Copy media file
    const srcPath = srcRel.target;
    const srcFile = sourceZip.file(srcPath.replace(/^\//, ''));
    if (!srcFile) continue;
    const content = await srcFile.async('arraybuffer');
    const tgtPath = srcPath; // same path
    tgtZip.file(tgtPath, content);
    // Create new relationship in target
    const newRId = `rId${nextRId.current++}`;
    tgtRels.push({ id: newRId, type: srcRel.type, target: srcRel.target });
    relRIdMap.set(rId, newRId);
  }

  // Deep-copy source children, remapping rIds
  for (const srcChild of childrenToCopy) {
    const cloned = doc.importNode ? doc.importNode(srcChild, true) : srcChild.cloneNode(true);
    // Remap rIds
    const clonedElems = [];
    collectAllDescendants(cloned, clonedElems);
    clonedElems.push(cloned);
    for (const el of clonedElems) {
      for (const attr of el.attributes) {
        if (attr.namespaceURI === R_NS && (attr.localName === 'embed' || attr.localName === 'id' || attr.localName === 'link' || attr.localName === 'href')) {
          const mapped = relRIdMap.get(attr.value);
          if (mapped) attr.value = mapped;
        }
      }
    }
    // Apply font
    applyFontToElement(cloned, 'Century Schoolbook', 12);
    tgtCell.appendChild(cloned);
  }
}

function collectAllDescendants(el, arr) {
  for (const child of el.children) {
    arr.push(child);
    collectAllDescendants(child, arr);
  }
}

function removeTableBorders(tbl) {
  const doc = tbl.ownerDocument;
  // Remove tblBorders from tblPr
  let tblPr = null;
  for (const child of tbl.children) {
    if (child.localName === 'tblPr' && child.namespaceURI === W_NS) { tblPr = child; break; }
  }
  if (tblPr) {
    const toRemove = [];
    for (const child of tblPr.children) {
      if (child.localName === 'tblBorders' && child.namespaceURI === W_NS) toRemove.push(child);
    }
    toRemove.forEach(c => c.remove());
  }
  // Remove tcBorders from all tcPr
  const tcPrs = tbl.getElementsByTagNameNS(W_NS, 'tcPr');
  for (let i = 0; i < tcPrs.length; i++) {
    const tcPr = tcPrs[i];
    const toRemove = [];
    for (const child of tcPr.children) {
      if (child.localName === 'tcBorders' && child.namespaceURI === W_NS) toRemove.push(child);
    }
    toRemove.forEach(c => c.remove());
  }
}

// ─────────────────────────────────────
//  Detect format
// ─────────────────────────────────────

const DEPT_MAP = {
  "COMPUTER SCIENCE AND ENGINEERING": "COMPUTER SCIENCE AND ENGINEERING",
  "CSE": "COMPUTER SCIENCE AND ENGINEERING",
  "ECE": "ELECTRONICS AND COMMUNICATION ENGINEERING",
  "EEE": "ELECTRICAL AND ELECTRONICS ENGINEERING",
  "IT": "INFORMATION TECHNOLOGY",
  "MECH": "MECHANICAL ENGINEERING",
  "CIVIL": "CIVIL ENGINEERING",
  "AI&DS": "ARTIFICIAL INTELLIGENCE AND DATA SCIENCE",
  "AIDS": "ARTIFICIAL INTELLIGENCE AND DATA SCIENCE",
  "AIML": "ARTIFICIAL INTELLIGENCE AND MACHINE LEARNING",
  "CSBS": "COMPUTER SCIENCE AND BUSINESS SYSTEMS",
  "MBA": "MASTER OF BUSINESS ADMINISTRATION",
  "MCA": "MASTER OF COMPUTER APPLICATIONS",
  "BME": "BIOMEDICAL ENGINEERING",
  "AGRI": "AGRICULTURAL ENGINEERING",
};
const DEPT_MAP_KEYS = Object.keys(DEPT_MAP);

function detectFormat(paras, tables) {
  for (const p of paras) {
    const txt = getParaText(p);
    const nt = norm(txt);
    if (/course code|registration number|year \/ semester|internal assessment/i.test(nt)) return 'iat';
  }
  for (const tbl of tables) {
    const rows = getChildElements(tbl, 'tr');
    for (const row of rows) {
      const cells = getChildElements(row, 'tc');
      for (const cell of cells) {
        const ct = norm(cell.textContent);
        if (/course code|registration number|year \/ semester|internal assessment/i.test(ct)) return 'iat';
      }
    }
  }
  return 'endsem';
}

function getChildElements(parent, localName) {
  const result = [];
  for (const child of parent.children) {
    if (child.localName === localName && child.namespaceURI === W_NS) {
      result.push(child);
    }
  }
  return result;
}

function getAllDescendantElements(parent, localName) {
  return Array.from(parent.getElementsByTagNameNS(W_NS, localName));
}

// ─────────────────────────────────────
//  EndSem parser
// ─────────────────────────────────────

function parseEndsem(paras) {
  const data = { semester: '', department: '', subject_code_name: '', regulation: '', part_a: [], part_b: [] };
  for (const p of paras) {
    const t = getParaText(p);
    if (!t) continue;
    if (!data.semester) {
      const m = t.match(/((?:First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth)\s+Semester)/i);
      if (m) data.semester = m[1];
    }
    if (!data.department) {
      const normalized = t.toUpperCase().replace(/[^A-Z0-9& ]/g, '').replace(/\s+/g, ' ').trim();
      if (DEPT_MAP[normalized]) data.department = DEPT_MAP[normalized];
    }
    if (!data.subject_code_name) {
      const m = t.match(/^([A-Z]{2,6}\d{3,4})\s+(.*)$/i);
      if (m) {
        const code = m[1].trim();
        let name = m[2].trim();
        name = name.replace(/^and\s+/i, '');
        data.subject_code_name = `${code} - ${name}`;
      }
    }
    if (!data.regulation) {
      const m = t.match(/Regulation\s*\(?\s*(\d{4})\s*\)?/i);
      if (m) data.regulation = m[1];
    }
  }
  parseQuestionTables(paras, data);
  return data;
}

// ─────────────────────────────────────
//  IAT parser
// ─────────────────────────────────────

const IAT_LABEL_MAP = {
  'branch': 'department',
  'dept': 'department',
  'department': 'department',
  'course code & title': 'subject_code_name',
  'course code and title': 'subject_code_name',
  'course code & name': 'subject_code_name',
  'subject': 'subject_code_name',
  'course title': 'subject_code_name',
  'year / semester': 'semester_raw',
  'year/semester': 'semester_raw',
  'semester': 'semester',
  'degree': 'degree',
};

const SEM_ORDINALS = {
  '1': 'First', 'i': 'First',
  '2': 'Second', 'ii': 'Second',
  '3': 'Third', 'iii': 'Third',
  '4': 'Fourth', 'iv': 'Fourth',
  '5': 'Fifth', 'v': 'Fifth',
  '6': 'Sixth', 'vi': 'Sixth',
  '7': 'Seventh', 'vii': 'Seventh',
  '8': 'Eighth', 'viii': 'Eighth',
};

function semFromYearSem(raw) {
  const parts = raw.split(/[/\s]+/).map(p => p.trim().toLowerCase()).filter(Boolean);
  const token = parts.length >= 2 ? parts[1] : (parts[0] || '');
  return (SEM_ORDINALS[token] || token.charAt(0).toUpperCase() + token.slice(1)) + ' Semester';
}

function parseIat(tables) {
  const data = { semester: '', department: '', subject_code_name: '', regulation: '', degree: '', part_a: [], part_b: [] };
  for (const tbl of tables) {
    const rows = getChildElements(tbl, 'tr');
    for (const row of rows) {
      const cells = getChildElements(row, 'tc');
      const texts = Array.from(cells).map(c => norm(c.textContent));
      const rawTexts = Array.from(cells).map(c => (c.textContent || '').trim());
      if (texts.some(t => t === 'degree') && texts.some(t => t === 'branch')) {
        const di = texts.indexOf('degree');
        const bi = texts.indexOf('branch');
        if (di + 1 < rawTexts.length) data.degree = rawTexts[di + 1];
        if (bi + 1 < rawTexts.length) data.department = rawTexts[bi + 1];
      }
      for (let ci = 0; ci < texts.length; ci++) {
        const label = texts[ci];
        if (!label) continue;
        let matchedKey = null;
        for (const [lbl, key] of Object.entries(IAT_LABEL_MAP)) {
          if (label.includes(lbl)) { matchedKey = key; break; }
        }
        if (!matchedKey) continue;
        let value = '';
        for (let vi = ci + 1; vi < rawTexts.length; vi++) {
          if (rawTexts[vi]) { value = rawTexts[vi]; break; }
        }
        if (!value) continue;
        if (matchedKey === 'semester_raw') {
          data.semester = semFromYearSem(value);
        } else if (matchedKey === 'department') {
          if (!data.department && !/^B\.?(E|TECH)|^M\.?(E|TECH)/i.test(value)) {
            data.department = value;
          }
        } else {
          data[matchedKey] = value;
        }
      }
    }
  }
  parseQuestionTables(parasFromTables(tables), data);
  return data;
}

function parasFromTables(tables) {
  const all = [];
  for (const tbl of tables) {
    const rows = getChildElements(tbl, 'tr');
    for (const row of rows) {
      const cells = getChildElements(row, 'tc');
      for (const cell of cells) {
        const ps = getChildElements(cell, 'p');
        ps.forEach(p => all.push(p));
      }
    }
  }
  return all;
}

// ─────────────────────────────────────
//  Shared question-table parser
// ─────────────────────────────────────

function isOrRow(cellTexts) {
  const joined = cellTexts.join('').replace(/\s+/g, '').toUpperCase();
  return /^\(OR\)+$/.test(joined);
}

function colIdx(headers, pattern) {
  for (let i = 0; i < headers.length; i++) {
    if (pattern.test(headers[i])) return i;
  }
  return -1;
}

function safe(cells, idx, def = '') {
  if (idx < 0 || idx >= cells.length) return def;
  return (cells[idx] || '').trim() || def;
}

function parseQuestionTables(paras, data) {
  const tables = [];
  paras.forEach(p => {
    let tbl = p.parentNode;
    while (tbl && tbl.localName !== 'tbl') tbl = tbl.parentNode;
    if (tbl && !tables.includes(tbl)) tables.push(tbl);
  });
  if (tables.length === 0) {
    const doc = paras.length ? (paras[0].parentNode?.ownerDocument || paras[0].ownerDocument) : null;
    if (doc) {
      const body = doc.getElementsByTagNameNS(W_NS, 'body')[0];
      if (body) tables.push(...getChildElements(body, 'tbl'));
    }
  }
  for (const tbl of tables) {
    const rows = getChildElements(tbl, 'tr');
    if (rows.length < 2) continue;
    const hCells = getChildElements(rows[0], 'tc');
    const headers = Array.from(hCells).map(c => norm(c.textContent));
    const hasUnit = headers.some(h => h.includes('unit'));
    const hasMark = headers.some(h => h.includes('mark'));
    const hasQno = headers.some(h => /q[\.\s]*no/.test(h));
    const hasKLevel = headers.some(h => (/\bk\b/.test(h) && (h.includes('level') || h.includes('k1'))) || /^kl$/i.test(h));
    const hasCo = headers.some(h => /^co$|^c\.o|co\b/.test(h));
    let partKey = null;
    if (hasQno && hasUnit && hasKLevel && !hasMark) {
      partKey = 'part_a';
    } else if (hasQno && hasMark) {
      partKey = 'part_b';
    } else if (hasQno && hasKLevel && hasCo && !hasUnit && !hasMark) {
      const iatTableCount = data.part_a.filter(q => !q.is_or).length + data.part_b.filter(q => !q.is_or).length;
      partKey = 'part_a';
      if (data.part_a.length > 0 && (iatTableCount > 0 || headers.some(h => /mark/i.test(h)))) {
        partKey = 'part_b';
      }
    }
    if (!partKey) continue;
    const qCol = colIdx(headers, /q[\.\s]*no/);
    const qsCol = colIdx(headers, /question/);
    const mkCol = colIdx(headers, /mark/);
    const unCol = colIdx(headers, /unit/);
    const klCol = colIdx(headers, /k\b|k.?level|^kl$/i);
    const coCol = colIdx(headers, /\bco\b/);
    const qsCellIdx = qsCol >= 0 ? qsCol : 1;
    for (let ri = 1; ri < rows.length; ri++) {
      const cells = getChildElements(rows[ri], 'tc');
      const ct = Array.from(cells).map(c => (c.textContent || '').trim());
      if (partKey === 'part_b' && isOrRow(ct)) {
        data.part_b.push({ is_or: true });
        continue;
      }
      if (ct[0]) {
        const entry = {
          q_no: qCol >= 0 ? safe(ct, qCol) : '',
          question: qsCol >= 0 ? safe(ct, qsCol) : '',
          unit: unCol >= 0 ? safe(ct, unCol) : '',
          k_level: klCol >= 0 ? safe(ct, klCol) : '',
          co: coCol >= 0 ? safe(ct, coCol) : '',
          _srcCellNode: cells[qsCellIdx],
        };
        if (partKey === 'part_b') {
          entry.marks = mkCol >= 0 ? safe(ct, mkCol) : '';
          entry.is_or = false;
        }
        data[partKey].push(entry);
      }
    }
  }
}

// ─────────────────────────────────────
//  Main parse entry point
// ─────────────────────────────────────

export async function parseDocx(file) {
  const zip = await JSZip.loadAsync(file);
  let docXmlStr = await zip.file('word/document.xml').async('string');
  const parser = new DOMParser();
  const doc = parser.parseFromString(docXmlStr, 'text/xml');
  const body = doc.getElementsByTagNameNS(W_NS, 'body')[0];
  const paras = body ? getChildElements(body, 'p') : [];
  const tables = body ? getChildElements(body, 'tbl') : [];
  const fmt = detectFormat(paras, tables);
  const data = fmt === 'iat' ? parseIat(tables) : parseEndsem(paras);
  data._format = fmt;
  data._sourceDoc = doc;
  data._sourceZip = zip;
  return data;
}

// ─────────────────────────────────────
//  Fill template
// ─────────────────────────────────────

export async function generateDocx(data) {
  const resp = await fetch('/question_paper_template.docx');
  const templateBuf = await resp.arrayBuffer();
  const tgtZip = await JSZip.loadAsync(templateBuf);

  let docXmlStr = await tgtZip.file('word/document.xml').async('string');
  const parser = new DOMParser();
  const doc = parser.parseFromString(docXmlStr, 'text/xml');

  // Ensure Math and Drawing namespaces are declared on root element for Word Equations & Images
  if (doc.documentElement) {
    if (!doc.documentElement.getAttribute('xmlns:m')) doc.documentElement.setAttribute('xmlns:m', M_NS);
    if (!doc.documentElement.getAttribute('xmlns:wp')) doc.documentElement.setAttribute('xmlns:wp', WP_NS);
    if (!doc.documentElement.getAttribute('xmlns:a')) doc.documentElement.setAttribute('xmlns:a', A_NS);
    if (!doc.documentElement.getAttribute('xmlns:pic')) doc.documentElement.setAttribute('xmlns:pic', PIC_NS);
    if (!doc.documentElement.getAttribute('xmlns:r')) doc.documentElement.setAttribute('xmlns:r', R_NS);
  }

  // Ensure default image content types in [Content_Types].xml
  const ctFile = tgtZip.file('[Content_Types].xml');
  let ctDoc = null;
  if (ctFile) {
    const ctXml = await ctFile.async('string');
    ctDoc = parser.parseFromString(ctXml, 'text/xml');
    const ctRoot = ctDoc.documentElement;
    const ensureDefault = (ext, mime) => {
      let found = false;
      for (const child of ctRoot.children) {
        if (child.localName === 'Default' && (child.getAttribute('Extension') || '').toLowerCase() === ext) {
          found = true;
          break;
        }
      }
      if (!found) {
        const def = ctDoc.createElementNS('http://schemas.openxmlformats.org/package/2006/content-types', 'Default');
        def.setAttribute('Extension', ext);
        def.setAttribute('ContentType', mime);
        ctRoot.appendChild(def);
      }
    };
    ensureDefault('png', 'image/png');
    ensureDefault('jpeg', 'image/jpeg');
    ensureDefault('jpg', 'image/jpeg');
    ensureDefault('gif', 'image/gif');
  }

  const body = doc.getElementsByTagNameNS(W_NS, 'body')[0];
  const allParas = body ? getChildElements(body, 'p') : [];

  function findParaByText(textPattern) {
    for (const p of allParas) {
      if (textPattern.test(getParaText(p))) return p;
    }
    return null;
  }

  // Line spacing 1.15 for the 3 institutional header paragraphs:
  // "C.K. College of Engineering & Technology, Cuddalore – 607 003."
  // "(An Autonomous Institution, Affiliated to Anna University, Chennai)"
  // "B.E. / B.Tech. End Semester Theory Examinations, ..."
  for (const p of allParas) {
    const txt = getParaText(p);
    if (
      txt.includes("C.K. College") ||
      txt.includes("Affiliated to Anna University") ||
      txt.includes("End Semester Theory Examinations")
    ) {
      let pPr = null;
      for (const child of p.children) {
        if (child.localName === 'pPr' && child.namespaceURI === W_NS) { pPr = child; break; }
      }
      if (!pPr) {
        pPr = doc.createElementNS(W_NS, 'pPr');
        p.insertBefore(pPr, p.firstChild);
      }
      let spacing = null;
      for (const child of pPr.children) {
        if (child.localName === 'spacing' && child.namespaceURI === W_NS) { spacing = child; break; }
      }
      if (!spacing) {
        spacing = doc.createElementNS(W_NS, 'spacing');
        pPr.appendChild(spacing);
      }
      spacing.setAttributeNS(W_NS, 'w:line', '276');
      spacing.setAttributeNS(W_NS, 'w:lineRule', 'auto');
      spacing.setAttributeNS(W_NS, 'w:before', '0');
      spacing.setAttributeNS(W_NS, 'w:after', '0');
    }
  }

  // Question Paper Code across all paragraphs (including drawings/textboxes)
  const allDocParas = Array.from(doc.getElementsByTagNameNS(W_NS, 'p'));
  const codeVal = (data.qp_code || data.qpCode || "").trim();
  for (const p of allDocParas) {
    const txt = getParaText(p);
    if (/Question Paper Code/i.test(txt)) {
      setParaText(p, `Question Paper Code: ${codeVal}`, 'Century Schoolbook', 12, true, false);
    }
  }

  // Institutional Header 3 Lines: Center layout, reset indents, uniform alignment
  const examSessionText = (data.exam_session || data.examSession || "Nov./Dec. 2026").trim();
  const cleanSession = examSessionText.endsWith('.') ? examSessionText : `${examSessionText}.`;
  for (const p of allDocParas) {
    const txt = getParaText(p);
    if (txt.includes("C.K. College") || (txt.includes("College of Engineering") && !txt.includes("Autonomous"))) {
      setParaText(p, "C.K. College of Engineering & Technology, Cuddalore – 607 003.", 'Century Schoolbook', 14, true, true);
    } else if (txt.includes("Affiliated to Anna University") || txt.includes("Autonomous Institution")) {
      setParaText(p, "(An Autonomous Institution, Affiliated to Anna University, Chennai)", 'Century Schoolbook', 11, false, true);
    } else if (/End Semester Theory Examinations/i.test(txt)) {
      const parts = txt.split(/End Semester Theory Examinations/i);
      const prefix = parts[0]?.trim() ? `${parts[0].trim()} ` : "B.E. / B.Tech. ";
      setParaText(p, `${prefix}End Semester Theory Examinations, ${cleanSession}`, 'Century Schoolbook', 12, false, true);
    }
  }

  // Semester
  const semPara = findParaByText(/^Semester$/i) ||
    allDocParas.find(p => /^Semester$/i.test(getParaText(p).trim()));
  if (semPara && data.semester) {
    setParaText(semPara, data.semester, 'Century Schoolbook', 12, true);
  }

  // Department (Offering Department in bold)
  const deptPara = findParaByText(/^Name of the Department$/i) ||
    allDocParas.find(p => /^Name of the Department$/i.test(getParaText(p).trim())) ||
    allDocParas.find(p => /Enter Offering Department/i.test(getParaText(p).trim()));
  const offeringDeptVal = (data.offering_department || data.department || "").trim();
  if (deptPara && offeringDeptVal && offeringDeptVal !== "Enter Offering Department") {
    setParaText(deptPara, offeringDeptVal, 'Century Schoolbook', 12, true);
  }

  // Subject
  const subPara = findParaByText(/^Subject Code and Subject Name$/i) ||
    allDocParas.find(p => /^Subject Code and Subject Name$/i.test(getParaText(p).trim()));
  if (subPara && data.subject_code_name) {
    setParaText(subPara, data.subject_code_name, 'Century Schoolbook', 12, true);
  }

  // Common To
  const commonPara = findParaByText(/Common to/i) ||
    allDocParas.find(p => /Common to/i.test(getParaText(p)));
  if (commonPara && data.common_to) {
    setParaText(commonPara, data.common_to, 'Century Schoolbook', 12, false);
  }

  // Regulation
  for (const p of allDocParas) {
    const txt = getParaText(p);
    if (/Regulation\s+\d{4}/i.test(txt)) {
      if (data.regulation) {
        setParaText(p, `(Regulation ${data.regulation})`, 'Century Schoolbook', 12, false);
      }
      break;
    }
  }

  // Find Part A & B tables
  const tables = body ? getChildElements(body, 'tbl') : [];
  let partATbl = null;
  let partBTbl = null;
  for (const tbl of tables) {
    const rows = getChildElements(tbl, 'tr');
    if (!partATbl) {
      const hText = rows.length > 0 ? norm(rows[0].textContent) : '';
      if ((hText.includes('q.no') || hText.includes('q. no')) && rows.length >= 10) partATbl = tbl;
    }
    if (!partBTbl && partATbl && tbl !== partATbl) {
      const hText = rows.length > 0 ? norm(rows[0].textContent) : '';
      if ((hText.includes('q.no') || hText.includes('q. no')) && rows.length >= 6) partBTbl = tbl;
    }
    if (partATbl && partBTbl) break;
  }

  // Fallback by index
  if (!partATbl && tables.length >= 2) {
    const hTxt = tables[0].textContent.toLowerCase();
    if (hTxt.includes('q.no') || hTxt.includes('q. no')) partATbl = tables[0];
    if (tables.length >= 4 && (tables[2].textContent.toLowerCase().includes('q.no') || tables[2].textContent.toLowerCase().includes('q. no'))) {
      partATbl = tables[2];
      if (tables.length >= 5) partBTbl = tables[4];
    }
  }

  // Remove borders from Part A and Part B tables
  if (partATbl) removeTableBorders(partATbl);
  if (partBTbl) removeTableBorders(partBTbl);

  // Remove 1 cell from Reg No table (Table 0)
  if (tables.length > 0) {
    const t0Rows = getChildElements(tables[0], 'tr');
    if (t0Rows.length > 0) {
      const t0Cells = getChildElements(t0Rows[0], 'tc');
      if (t0Cells.length > 1) {
        t0Cells[t0Cells.length - 1].remove();
      }
    }
  }

  // Load source relationships and target relationships
  let srcRels = {};
  const sourceZip = data._sourceZip;
  if (sourceZip) {
    const srcRelsFile = sourceZip.file('word/_rels/document.xml.rels');
    if (srcRelsFile) {
      const srcRelsXml = await srcRelsFile.async('string');
      srcRels = parseRelationships(srcRelsXml);
    }
  }

  let tgtRels = [];
  let tgtRelsXmlStr = '';
  const tgtRelsFile = tgtZip.file('word/_rels/document.xml.rels');
  if (tgtRelsFile) {
    tgtRelsXmlStr = await tgtRelsFile.async('string');
    tgtRels = parseRelationshipArray(tgtRelsXmlStr);
  }
  let maxId = 0;
  tgtRels.forEach(r => {
    const m = (r.id || '').match(/^rId(\d+)$/);
    if (m) maxId = Math.max(maxId, parseInt(m[1], 10));
  });
  const nextRId = { current: Math.max(tgtRels.length + 1, maxId + 1) };
  const relRIdMap = new Map();
  const imgCounter = { current: 1 };
  const zipContext = { tgtZip, tgtRels, nextRId, imgCounter };

  // Handle Single-Part Either-OR Pattern (e.g. Engineering Graphics: PART - A 5 x 20 = 100 Marks, no PART - B)
  if (data.is_single_part_either_or) {
    const partAPara = allDocParas.find(p => /PART\s*[–\-—]\s*A/i.test(getParaText(p)));
    if (partAPara) {
      setParaText(partAPara, data.part_a_heading || 'PART – A  (5 × 20 = 100 Marks)', 'Century Schoolbook', 12, true, true);
    }
    const partBPara = allDocParas.find(p => /PART\s*[–\-—]\s*B/i.test(getParaText(p)));
    if (partBPara && partBPara.parentNode) {
      partBPara.remove();
    }
    if (partATbl && partATbl.parentNode) {
      partATbl.remove();
      partATbl = null;
    }
  }

  // Fill Part A
  if (partATbl && data.part_a && data.part_a.length) {
    const rows = getChildElements(partATbl, 'tr');
    if (rows.length > 0) {
      const hCells = getChildElements(rows[0], 'tc');
      if (hCells.length > 0) setCellPlain(hCells[0], 'Q.No', 'Century Schoolbook', 12, true, true, 'center');
      if (hCells.length > 1) setCellPlain(hCells[1], 'Questions', 'Century Schoolbook', 12, true, true, 'center');
      if (hCells.length > 2) setCellPlain(hCells[2], 'Marks', 'Century Schoolbook', 12, true, true, 'center');
      if (hCells.length > 3) setCellPlain(hCells[3], 'KL', 'Century Schoolbook', 12, true, true, 'center');
      if (hCells.length > 4) setCellPlain(hCells[4], 'CO', 'Century Schoolbook', 12, true, true, 'center');
    }
    let qIdx = 0;
    for (let ri = 1; ri < rows.length && qIdx < data.part_a.length; ri++) {
      const cells = getChildElements(rows[ri], 'tc');
      if (cells.length < 2) continue;
      // Guarantee top alignment across all data cells
      for (const c of cells) setCellVAlign(c, 'top');
      const numText = cells[0].textContent.trim();
      if (/^\d+\.?$/.test(numText) && (!cells[1].textContent.trim() || cells[1].textContent.trim().toLowerCase().includes('enter question'))) {
        const q = data.part_a[qIdx];
        let finalQNo = q.q_no || (numText.endsWith('.') ? numText : `${numText}.`);
        if (finalQNo && !finalQNo.trim().endsWith('.')) finalQNo = finalQNo.trim() + '.';
        setCellPlain(cells[0], finalQNo, 'Century Schoolbook', 12, true, false, 'top');
        // Rich content transfer or plain insertion with Justify alignment
        const srcCell = q._srcCellNode;
        if (srcCell && sourceZip && cellHasRealContent(srcCell)) {
          await transferCellContent(srcCell, cells[1], sourceZip, tgtZip, srcRels, tgtRels, relRIdMap, nextRId);
          formatQuestionCellJustified(cells[1]);
        } else {
          await setQuestionCellPlain(cells[1], q.question, 'Century Schoolbook', 12, zipContext);
        }
        setCellVAlign(cells[1], 'top');
        if (cells.length > 2) setCellPlain(cells[2], q.marks || '2', 'Century Schoolbook', 12, true, false, 'top');
        if (cells.length > 3) setCellPlain(cells[3], String(q.k_level || 'K1').replace(/^KL/i, 'K'), 'Century Schoolbook', 12, true, false, 'top');
        if (cells.length > 4) setCellPlain(cells[4], q.co, 'Century Schoolbook', 12, true, false, 'top');
        qIdx++;
      }
    }
  }

  // Fill Part B
  if (partBTbl && data.part_b && data.part_b.length) {
    const rows = getChildElements(partBTbl, 'tr');
    // Set headers (center center layout)
    if (rows.length > 0) {
      const hCells = getChildElements(rows[0], 'tc');
      if (hCells.length > 0) setCellPlain(hCells[0], 'Q.No', 'Century Schoolbook', 12, true, true, 'center');
      if (hCells.length > 1) setCellPlain(hCells[1], 'Questions', 'Century Schoolbook', 12, true, true, 'center');
      if (hCells.length > 2) setCellPlain(hCells[2], 'Marks', 'Century Schoolbook', 12, true, true, 'center');
      if (hCells.length > 3) setCellPlain(hCells[3], 'KL', 'Century Schoolbook', 12, true, true, 'center');
      if (hCells.length > 4) setCellPlain(hCells[4], 'CO', 'Century Schoolbook', 12, true, true, 'center');
    }
    const pbQs = data.part_b.filter(q => !q.is_or);
    let qIdx = 0;
    for (let ri = 1; ri < rows.length; ri++) {
      const cells = getChildElements(rows[ri], 'tc');
      if (cells.length === 0) continue;

      // Handle (OR) row formatting: center center layout
      const rowText = cells.map(c => c.textContent.trim()).join(' ');
      if (/(\(OR\)|\[OR\]|^\s*OR\s*$|\bOR\b)/i.test(rowText)) {
        for (const c of cells) {
          setCellVAlign(c, 'center');
          const ps = getChildElements(c, 'p');
          for (const p of ps) {
            let pPr = null;
            for (const child of p.children) {
              if (child.localName === 'pPr' && child.namespaceURI === W_NS) { pPr = child; break; }
            }
            if (!pPr) {
              pPr = doc.createElementNS(W_NS, 'pPr');
              p.insertBefore(pPr, p.firstChild);
            }
            // Strip any indents that skew horizontal centering
            const inds = [];
            for (const child of pPr.children) {
              if (child.localName === 'ind' && child.namespaceURI === W_NS) inds.push(child);
            }
            inds.forEach(c => c.remove());

            let jc = null;
            for (const child of pPr.children) {
              if (child.localName === 'jc' && child.namespaceURI === W_NS) { jc = child; break; }
            }
            if (!jc) { jc = doc.createElementNS(W_NS, 'jc'); pPr.appendChild(jc); }
            jc.setAttributeNS(W_NS, 'w:val', 'center');

            if (/OR/i.test(p.textContent)) {
              const runs = getChildElements(p, 'r');
              if (runs.length === 0) {
                const r = doc.createElementNS(W_NS, 'r');
                const rPr = doc.createElementNS(W_NS, 'rPr');
                setRunFont(rPr, 'Century Schoolbook', 12);
                const b = doc.createElementNS(W_NS, 'b');
                rPr.appendChild(b);
                r.appendChild(rPr);
                const t = doc.createElementNS(W_NS, 't');
                t.textContent = '(OR)';
                r.appendChild(t);
                p.appendChild(r);
              } else {
                for (const r of runs) {
                  let rPr = null;
                  for (const child of r.children) {
                    if (child.localName === 'rPr' && child.namespaceURI === W_NS) { rPr = child; break; }
                  }
                  if (!rPr) {
                    rPr = doc.createElementNS(W_NS, 'rPr');
                    r.insertBefore(rPr, r.firstChild);
                  }
                  setRunFont(rPr, 'Century Schoolbook', 12);
                  let b = null;
                  for (const child of rPr.children) {
                    if (child.localName === 'b' && child.namespaceURI === W_NS) { b = child; break; }
                  }
                  if (!b) {
                    b = doc.createElementNS(W_NS, 'b');
                    rPr.appendChild(b);
                  }
                  for (const t of getChildElements(r, 't')) {
                    if (/OR/i.test(t.textContent)) {
                      t.textContent = '(OR)';
                    }
                  }
                }
              }
            }
          }
        }
        continue;
      }

      // Guarantee top alignment across all question data cells
      for (const c of cells) setCellVAlign(c, 'top');

      if (cells.length < 2 || qIdx >= pbQs.length) continue;
      const qNoText = cells[0].textContent.trim();
      const isEmptyOrEnter = !cells[1].textContent.trim() || cells[1].textContent.trim().toLowerCase().includes('enter question');
      if (!isEmptyOrEnter) continue;
      // Set up Q.No and row data
      const q = pbQs[qIdx];
      const marksVal = q.marks || '16';

      let finalQNo = q.q_no || qNoText;
      if (finalQNo && !finalQNo.trim().endsWith('.')) {
        finalQNo = finalQNo.trim() + '.';
      }

      const fillRowData = async (targetCells, qNoVal, questionVal, mkVal, klVal, coVal) => {
        for (const c of targetCells) setCellVAlign(c, 'top');
        setCellPlain(targetCells[0], qNoVal, 'Century Schoolbook', 12, true, false, 'top');
        // Add noWrap to Q.No cell
        const tc = targetCells[0];
        let tcPr = null;
        for (const child of tc.children) {
          if (child.localName === 'tcPr' && child.namespaceURI === W_NS) { tcPr = child; break; }
        }
        if (tcPr) {
          let hasNoWrap = false;
          for (const child of tcPr.children) {
            if (child.localName === 'noWrap' && child.namespaceURI === W_NS) { hasNoWrap = true; break; }
          }
          if (!hasNoWrap) {
            const nw = doc.createElementNS(W_NS, 'noWrap');
            tcPr.appendChild(nw);
          }
        }
        await setQuestionCellPlain(targetCells[1], questionVal, 'Century Schoolbook', 12, zipContext);
        setCellVAlign(targetCells[1], 'top');
        if (targetCells.length > 2) setCellPlain(targetCells[2], mkVal ? String(mkVal) : '', 'Century Schoolbook', 12, true, false, 'top');
        if (targetCells.length > 3) setCellPlain(targetCells[3], String(klVal || '').replace(/^KL/i, 'K'), 'Century Schoolbook', 12, true, false, 'top');
        if (targetCells.length > 4) setCellPlain(targetCells[4], coVal || '', 'Century Schoolbook', 12, true, false, 'top');
      };

      const applyCellBottomSpacing = (targetCells, spacingDxa = '120') => {
        for (const c of targetCells) {
          let tcPr = null;
          for (const child of c.children) {
            if (child.localName === 'tcPr' && child.namespaceURI === W_NS) { tcPr = child; break; }
          }
          if (!tcPr) {
            tcPr = doc.createElementNS(W_NS, 'tcPr');
            c.insertBefore(tcPr, c.firstChild);
          }
          let tcMar = null;
          for (const child of tcPr.children) {
            if (child.localName === 'tcMar' && child.namespaceURI === W_NS) { tcMar = child; break; }
          }
          if (!tcMar) {
            tcMar = doc.createElementNS(W_NS, 'tcMar');
            tcPr.appendChild(tcMar);
          }
          let bottomMar = null;
          for (const child of tcMar.children) {
            if (child.localName === 'bottom' && child.namespaceURI === W_NS) { bottomMar = child; break; }
          }
          if (!bottomMar) {
            bottomMar = doc.createElementNS(W_NS, 'bottom');
            tcMar.appendChild(bottomMar);
          }
          bottomMar.setAttributeNS(W_NS, 'w:w', spacingDxa);
          bottomMar.setAttributeNS(W_NS, 'w:type', 'dxa');

          const ps = getChildElements(c, 'p');
          if (ps.length > 0) {
            const lastP = ps[ps.length - 1];
            let pPr = null;
            for (const child of lastP.children) {
              if (child.localName === 'pPr' && child.namespaceURI === W_NS) { pPr = child; break; }
            }
            if (!pPr) {
              pPr = doc.createElementNS(W_NS, 'pPr');
              lastP.insertBefore(pPr, lastP.firstChild);
            }
            let spNode = null;
            for (const child of pPr.children) {
              if (child.localName === 'spacing' && child.namespaceURI === W_NS) { spNode = child; break; }
            }
            if (!spNode) {
              spNode = doc.createElementNS(W_NS, 'spacing');
              pPr.appendChild(spNode);
            }
            spNode.setAttributeNS(W_NS, 'w:after', spacingDxa);
          }
        }
      };

      if (q.hasSubParts && q.subParts && q.subParts.length > 0) {
        const insertRef = rows[ri].nextSibling;
        if (q.intro && q.intro.trim()) {
          // Row 1: Intro heading with Q.No (e.g. 11(b). Describe American Independence movement)
          await fillRowData(cells, finalQNo, q.intro, '', '', '');
          // All subparts become cloned rows after this
          for (let si = 0; si < q.subParts.length; si++) {
            const sp = q.subParts[si];
            const newTr = rows[ri].cloneNode(true);
            partBTbl.insertBefore(newTr, insertRef);
            const newCells = getChildElements(newTr, 'tc');
            await fillRowData(newCells, '', `${sp.label} ${sp.text}`, sp.marks, sp.k_level, sp.co);
            if (si < q.subParts.length - 1) {
              applyCellBottomSpacing(newCells, '120');
            }
          }
        } else {
          // First subpart goes on the current row with Q.No! (e.g. 11(a). (i)). Describe... 8 K3 CO1)
          const sp0 = q.subParts[0];
          await fillRowData(cells, finalQNo, `${sp0.label} ${sp0.text}`, sp0.marks, sp0.k_level, sp0.co);
          if (q.subParts.length > 1) {
            applyCellBottomSpacing(cells, '120');
          }
          // Remaining subparts become cloned rows with blank Q.No! (e.g. "" (ii)). Write... 8 K3 CO1)
          for (let si = 1; si < q.subParts.length; si++) {
            const sp = q.subParts[si];
            const newTr = rows[ri].cloneNode(true);
            partBTbl.insertBefore(newTr, insertRef);
            const newCells = getChildElements(newTr, 'tc');
            await fillRowData(newCells, '', `${sp.label} ${sp.text}`, sp.marks, sp.k_level, sp.co);
            if (si < q.subParts.length - 1) {
              applyCellBottomSpacing(newCells, '120');
            }
          }
        }
      } else {
        // Normal single row
        const srcCell = q._srcCellNode;
        if (srcCell && sourceZip && cellHasRealContent(srcCell)) {
          await transferCellContent(srcCell, cells[1], sourceZip, tgtZip, srcRels, tgtRels, relRIdMap, nextRId);
          formatQuestionCellJustified(cells[1]);
          setCellPlain(cells[0], finalQNo, 'Century Schoolbook', 12, true, false, 'top');
          setCellVAlign(cells[1], 'top');
          if (cells.length > 2) setCellPlain(cells[2], marksVal, 'Century Schoolbook', 12, true, false, 'top');
          if (cells.length > 3) setCellPlain(cells[3], String(q.k_level || 'K1').replace(/^KL/i, 'K'), 'Century Schoolbook', 12, true, false, 'top');
          if (cells.length > 4) setCellPlain(cells[4], q.co, 'Century Schoolbook', 12, true, false, 'top');
        } else {
          await fillRowData(cells, finalQNo, q.question, marksVal, q.k_level, q.co);
        }
      }

      // When an entire either/or question is completed (option b), increase spacing by 0.5 (120 dxa = 6pt) before next question
      const isOptionB = /\(b\)/i.test(finalQNo) || /\(b\)/i.test(qNoText);
      const hasNextQuestion = qIdx < pbQs.length - 1;
      if (isOptionB && hasNextQuestion) {
        applyCellBottomSpacing(cells, '120');
      }

      qIdx++;
    }
  }

  // Ending Line after the last question table (to indicate end of question paper)
  const lastTbl = partBTbl || partATbl || (tables.length > 0 ? tables[tables.length - 1] : null);
  if (lastTbl && lastTbl.parentNode) {
    const parent = lastTbl.parentNode;
    let cur = lastTbl.nextSibling;
    let endPara = null;
    const trailingParas = [];
    while (cur) {
      const next = cur.nextSibling;
      if (cur.nodeType === 1) {
        if (cur.localName === 'p' && cur.namespaceURI === W_NS) {
          if (!endPara) {
            endPara = cur;
          } else {
            trailingParas.push(cur);
          }
        } else if (cur.localName === 'sectPr') {
          break;
        }
      }
      cur = next;
    }

    if (!endPara) {
      endPara = doc.createElementNS(W_NS, 'w:p');
      parent.insertBefore(endPara, lastTbl.nextSibling);
    }

    // Set endPara to centered "--------------------"
    setParaText(endPara, '------------------------------------------', 'Century Schoolbook', 12, true, true);

    // Spacing before: 240 dxa (12pt), after: 240 dxa (12pt)
    let pPr = null;
    for (const child of endPara.children) {
      if (child.localName === 'pPr' && child.namespaceURI === W_NS) { pPr = child; break; }
    }
    if (!pPr) {
      pPr = doc.createElementNS(W_NS, 'w:pPr');
      endPara.insertBefore(pPr, endPara.firstChild);
    }
    let spacing = null;
    for (const child of pPr.children) {
      if (child.localName === 'spacing' && child.namespaceURI === W_NS) { spacing = child; break; }
    }
    if (!spacing) {
      spacing = doc.createElementNS(W_NS, 'w:spacing');
      pPr.appendChild(spacing);
    }
    spacing.setAttributeNS(W_NS, 'w:before', '240');
    spacing.setAttributeNS(W_NS, 'w:after', '240');

    // Remove any trailing empty paragraphs that push margins or create a 3rd page
    for (const tp of trailingParas) {
      const text = getParaText(tp).trim();
      if (!text) {
        tp.remove();
      }
    }
  }

  // Apply font
  applyFontToDoc(doc, 'Century Schoolbook', 12);

  // Guarantee exact header fonts and sizes after applyFontToDoc
  // Institutional line 2: strictly 11pt (11px)
  for (const p of allDocParas) {
    const txt = getParaText(p);
    if (txt.includes("C.K. College") || (txt.includes("College of Engineering") && !txt.includes("Autonomous"))) {
      setParaText(p, "C.K. College of Engineering & Technology, Cuddalore – 607 003.", 'Century Schoolbook', 14, true, true);
    } else if (txt.includes("Affiliated to Anna University") || txt.includes("Autonomous Institution")) {
      setParaText(p, "(An Autonomous Institution, Affiliated to Anna University, Chennai)", 'Century Schoolbook', 11, false, true);
    } else if (/End Semester Theory Examinations/i.test(txt)) {
      const parts = txt.split(/End Semester Theory Examinations/i);
      const prefix = parts[0]?.trim() ? `${parts[0].trim()} ` : "B.E. / B.Tech. ";
      setParaText(p, `${prefix}End Semester Theory Examinations, ${cleanSession}`, 'Century Schoolbook', 12, false, true);
    }
  }

  // Serialize
  const serializer = new XMLSerializer();
  let newDocXml = serializer.serializeToString(doc);
  if (!newDocXml.startsWith('<?xml')) {
    newDocXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + newDocXml;
  }
  tgtZip.file('word/document.xml', newDocXml);

  // Write updated target relationships
  if (tgtRels.length > 0) {
    let relsXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    relsXml += '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n';
    for (const r of tgtRels) {
      const tm = r.targetMode ? ` TargetMode="${r.targetMode}"` : '';
      relsXml += `  <Relationship Id="${r.id}" Type="${r.type}" Target="${r.target}"${tm}/>\n`;
    }
    relsXml += '</Relationships>';
    tgtZip.file('word/_rels/document.xml.rels', relsXml);
  }

  // Write updated [Content_Types].xml (including image content types)
  if (ctDoc) {
    const ctSerializer = new XMLSerializer();
    tgtZip.file('[Content_Types].xml', ctSerializer.serializeToString(ctDoc));
  }

  const outBlob = await tgtZip.generateAsync({ type: 'blob' });
  return outBlob;
}

function parseRelationships(xmlStr) {
  const result = {};
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlStr, 'text/xml');
  const rels = doc.getElementsByTagName('Relationship');
  for (let i = 0; i < rels.length; i++) {
    const r = rels[i];
    result[r.getAttribute('Id')] = {
      id: r.getAttribute('Id'),
      type: r.getAttribute('Type'),
      target: r.getAttribute('Target'),
      targetMode: r.getAttribute('TargetMode') || null,
    };
  }
  return result;
}

function parseRelationshipArray(xmlStr) {
  const result = [];
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlStr, 'text/xml');
  const rels = doc.getElementsByTagName('Relationship');
  for (let i = 0; i < rels.length; i++) {
    const r = rels[i];
    result.push({
      id: r.getAttribute('Id'),
      type: r.getAttribute('Type'),
      target: r.getAttribute('Target'),
      targetMode: r.getAttribute('TargetMode') || null,
    });
  }
  return result;
}

// ─────────────────────────────────────
//  Map Database Paper to DOCX Template Data
// ─────────────────────────────────────

function stripHtmlToText(html) {
  if (!html) return "";
  let s = String(html);

  // Heal any corrupted ";base64," image URIs and decode basic HTML entities upfront
  s = healCorruptedBase64Html(s);
  s = decodeHtmlEntities(s);

  // 0. Extract and protect all diagram images and img tags upfront so mathematical/punctuation regexes NEVER touch them!
  const preservedImages = [];
  // Existing embedded image tokens (if stripHtmlToText is called again)
  s = s.replace(/__EMBED_IMAGE__([\s\S]*?)__END_EMBED_IMAGE__/g, (_, src) => {
    const idx = preservedImages.length;
    preservedImages.push(src.trim());
    return `\n@@IMGTOKEN${idx}@@\n`;
  });
  // Raw <img> tags: capture non-empty src from double, single, or unquoted attributes
  s = s.replace(/<img[^>]*src=(?:["']([^"']+)["']|([^\s>"']+))[^>]*>/gi, (_, src1, src2) => {
    const idx = preservedImages.length;
    const src = (src1 || src2 || '').trim();
    if (!src) return '';
    preservedImages.push(src);
    return `\n@@IMGTOKEN${idx}@@\n`;
  });

  // 0b. Protect already-tokenized matrices so calling stripHtmlToText twice NEVER strips "\\" row separators!
  const preservedMatrices = [];
  s = s.replace(/__MATRIX_([A-Z]+)__([\s\S]*?)__ENDMATRIX__/g, (fullMatch) => {
    const idx = preservedMatrices.length;
    preservedMatrices.push(fullMatch);
    return `@@MATTOKEN${idx}@@`;
  });

  // Comprehensive superscripts map (numbers, signs, latin lowercase + uppercase)
  const supMap = {
    '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
    '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
    'a': 'ᵃ', 'b': 'ᵇ', 'c': 'ᶜ', 'd': 'ᵈ', 'e': 'ᵉ', 'f': 'ᶠ', 'g': 'ᵍ', 'h': 'ʰ', 'i': 'ⁱ', 'j': 'ʲ',
    'k': 'ᵏ', 'l': 'ˡ', 'm': 'ᵐ', 'n': 'ⁿ', 'o': 'ᵒ', 'p': 'ᵖ', 'r': 'ʳ', 's': 'ˢ', 't': 'ᵗ', 'u': 'ᵘ',
    'v': 'ᵛ', 'w': 'ʷ', 'x': 'ˣ', 'y': 'ʸ', 'z': 'ᶻ',
    'A': 'ᴬ', 'B': 'ᴮ', 'C': 'ᶜ', 'D': 'ᴰ', 'E': 'ᴱ', 'F': 'ᶠ', 'G': 'ᴳ', 'H': 'ᴴ', 'I': 'ᴵ', 'J': 'ᴶ',
    'K': 'ᴷ', 'L': 'ᴸ', 'M': 'ᴹ', 'N': 'ᴺ', 'O': 'ᴼ', 'P': 'ᴾ', 'R': 'ᴿ', 'T': 'ᵀ', 'U': 'ᵁ', 'V': 'ⱽ', 'W': 'ᵂ'
  };

  // Comprehensive subscripts map (numbers, signs, variables)
  const subMap = {
    '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
    '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
    'a': 'ₐ', 'e': 'ₑ', 'h': 'ₕ', 'i': 'ᵢ', 'j': 'ⱼ', 'k': 'ₖ', 'l': 'ₗ', 'm': 'ₘ', 'n': 'ₙ',
    'o': 'ₒ', 'p': 'ₚ', 'r': 'ᵣ', 's': 'ₛ', 't': 'ₜ', 'u': 'ᵤ', 'v': 'ᵥ', 'x': 'ₓ'
  };

  const toSup = (str) => str.split('').map(c => supMap[c] || c).join('');
  const toSub = (str) => str.split('').map(c => subMap[c] || c).join('');

  // 1. Preserve LaTeX escaped curly braces \{ and \} FIRST so set notations like \{ (1,0,1) \} are preserved
  s = s.replace(/\\\{/g, "__LBRACE__");
  s = s.replace(/\\\}/g, "__RBRACE__");

  // 2. Set-builder bar: \mid -> |
  s = s.replace(/\\mid\b/g, "|");

  // Remove mathjax/ckeditor wrapper spans
  s = s.replace(/<span[^>]*class=["']math-tex["'][^>]*>(.*?)<\/span>/gi, "$1");

  // Strip math delimiters early: \(, \), \[, \], $$, $
  s = s.replace(/\\\(|\\\)/g, " ");
  s = s.replace(/\\\[|\\\]/g, " ");
  s = s.replace(/\$\$([\s\S]*?)\$\$/g, " $1 ");
  s = s.replace(/\$([^\$]+)\$/g, " $1 ");

  // 3. Detect and preserve matrices (bmatrix, pmatrix, vmatrix, Vmatrix, cases, matrix)
  s = s.replace(/\\begin\{(bmatrix|pmatrix|vmatrix|Vmatrix|matrix|cases)\}([\s\S]*?)\\end\{\1\}/gi, (_, type, body) => {
    const idx = preservedMatrices.length;
    preservedMatrices.push(`__MATRIX_${type.toUpperCase()}__${body}__ENDMATRIX__`);
    return `@@MATTOKEN${idx}@@`;
  });
  s = s.replace(/\b(bmatrix|pmatrix|vmatrix|Vmatrix|cases)\s+([\s\S]*?)\s+\1\b/gi, (_, type, body) => {
    const idx = preservedMatrices.length;
    preservedMatrices.push(`__MATRIX_${type.toUpperCase()}__${body}__ENDMATRIX__`);
    return `@@MATTOKEN${idx}@@`;
  });

  // 4. Matrix Transpose & Inverses: A^T, A^\top, A^\intercal, A^t, A^TA, A^TB, A^{-1}
  s = s.replace(/([A-Za-z0-9\)])\^\{?\\?(top|intercal|T|t)\}?/g, "$1ᵀ");
  s = s.replace(/([A-Za-z0-9\)])\^T([A-Za-z0-9])/g, "$1ᵀ $2");
  s = s.replace(/([A-Za-z0-9\)])\^\{?-1\}?/g, "$1⁻¹");
  s = s.replace(/([A-Za-z0-9\)])\^\{?-([0-9]+)\}?/g, (_, v, n) => `${v}⁻${toSup(n)}`);

  // 5. Blackboard bold sets: \mathbb{R}^n, \mathbb{R}^3, \mathbb{R}³, \mathbb R^4, \mathbb{R}, \mathbb{C}, \mathbb{Z}, etc.
  s = s.replace(/\\mathbb\s*\{?R\}?\^?([0-9nmij⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]?)/g, (_, n) => `ℝ${supMap[n] || n}`);
  s = s.replace(/\\mathbb\s*\{?R\}?\^\{([^}]+)\}/g, (_, inner) => `ℝ${toSup(inner)}`);
  s = s.replace(/\\mathbb\s*\{?R\}?/g, "ℝ");

  s = s.replace(/\\mathbb\s*\{?C\}?/g, "ℂ");
  s = s.replace(/\\mathbb\s*\{?Z\}?/g, "ℤ");
  s = s.replace(/\\mathbb\s*\{?N\}?/g, "ℕ");
  s = s.replace(/\\mathbb\s*\{?Q\}?/g, "ℚ");

  s = s.replace(/\\mathbf\s*\{?R\}?\^?([0-9nmij⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]?)/g, (_, n) => `ℝ${supMap[n] || n}`);
  s = s.replace(/\\mathbf\s*\{?R\}?\^\{([^}]+)\}/g, (_, inner) => `ℝ${toSup(inner)}`);
  s = s.replace(/\\mathbf\s*\{?R\}?/g, "ℝ");

  // Vector spaces like V=R^2, R^3, over R, in R^3
  s = s.replace(/\bR\^([0-9nmij⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ])/g, (_, n) => `ℝ${supMap[n] || n}`);
  s = s.replace(/\bR\^\{([^}]+)\}/g, (_, inner) => `ℝ${toSup(inner)}`);
  s = s.replace(/\bV\s*=\s*R\b/g, "V = ℝ");
  s = s.replace(/\bover\s+R\b/g, "over ℝ");
  s = s.replace(/\bin\s+R\b/g, "in ℝ");

  // 6. Linear mapping arrows & operators: T:R³->R², T : \mathbb{R}^3 \to \mathbb{R}^2
  s = s.replace(/([A-Za-z])\s*:\s*([ℝR][⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]?)\s*(?:->|→|\\to|\\rightarrow)\s*([ℝR][⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]?)/g, "$1 : $2 → $3");
  s = s.replace(/([A-Za-z])\s*:\s*([A-Za-z]+)\s*(?:->|→|\\to|\\rightarrow)\s*([A-Za-z]+)/g, "$1 : $2 → $3");
  s = s.replace(/(?:->|\\to|\\rightarrow|\\longrightarrow)/g, " → ");
  s = s.replace(/(?:<->|\\leftrightarrow|\\longleftrightarrow)/g, " ↔ ");
  s = s.replace(/(?:=>|\\implies|\\Longrightarrow)/g, " ⇒ ");
  s = s.replace(/(?:<=|\\Leftarrow)/g, " ⇐ ");
  s = s.replace(/(?:<=>|\\iff|\\Longleftrightarrow)/g, " ⇔ ");
  s = s.replace(/\\mapsto/g, " ↦ ");

  // 7. Inner products, norms and angles: \langle u, v \rangle -> ⟨u, v⟩, \|x\| -> ‖x‖
  s = s.replace(/\\langle\s*([^\\>]+?)\s*\\rangle/g, "⟨$1⟩");
  s = s.replace(/\\langle/g, "⟨");
  s = s.replace(/\\rangle/g, "⟩");
  s = s.replace(/\\Vert\s*([^\\|]+?)\s*\\Vert/g, "‖$1‖");
  s = s.replace(/\\\|\s*([^\\|]+?)\s*\\\|/g, "‖$1‖");

  // 8. Set & logic relations
  s = s.replace(/\\in\b/g, " ∈ ");
  s = s.replace(/\\notin\b/g, " ∉ ");
  s = s.replace(/\\subset(eq)?\b/g, " ⊆ ");
  s = s.replace(/\\supset(eq)?\b/g, " ⊇ ");
  s = s.replace(/\\cap\b/g, " ∩ ");
  s = s.replace(/\\cup\b/g, " ∪ ");
  s = s.replace(/\\setminus\b/g, " \\ ");
  s = s.replace(/\\emptyset\b/g, "∅");
  s = s.replace(/\\forall\b/g, "∀");
  s = s.replace(/\\exists\b/g, "∃");
  s = s.replace(/\\perp\b/g, "⊥");
  s = s.replace(/\\parallel\b/g, "∥");

  // 9. Greek letters
  const greekMap = [
    [/\\alpha\b/g, 'α'], [/\\beta\b/g, 'β'], [/\\gamma\b/g, 'γ'], [/\\delta\b/g, 'δ'],
    [/\\epsilon\b/g, 'ε'], [/\\zeta\b/g, 'ζ'], [/\\eta\b/g, 'η'], [/\\theta\b/g, 'θ'],
    [/\\iota\b/g, 'ι'], [/\\kappa\b/g, 'κ'], [/\\lambda\b/g, 'λ'], [/\\mu\b/g, 'μ'],
    [/\\nu\b/g, 'ν'], [/\\xi\b/g, 'ξ'], [/\\pi\b/g, 'π'], [/\\rho\b/g, 'ρ'],
    [/\\sigma\b/g, 'σ'], [/\\tau\b/g, 'τ'], [/\\upsilon\b/g, 'υ'], [/\\phi\b/g, 'φ'],
    [/\\chi\b/g, 'χ'], [/\\psi\b/g, 'ψ'], [/\\omega\b/g, 'ω'],
    [/\\Gamma\b/g, 'Γ'], [/\\Delta\b/g, 'Δ'], [/\\Theta\b/g, 'Θ'], [/\\Lambda\b/g, 'Λ'],
    [/\\Xi\b/g, 'Ξ'], [/\\Pi\b/g, 'Π'], [/\\Sigma\b/g, 'Σ'], [/\\Phi\b/g, 'Φ'],
    [/\\Psi\b/g, 'Ψ'], [/\\Omega\b/g, 'Ω']
  ];
  greekMap.forEach(([pat, rep]) => { s = s.replace(pat, rep); });

  // 10. Math operators
  const symMap = [
    [/\\degree\b/g, '°'], [/\\pm\b/g, '±'], [/\\mp\b/g, '∓'], [/\\times\b/g, '×'], [/\\div\b/g, '÷'],
    [/\\le(q)?\b/g, '≤'], [/\\ge(q)?\b/g, '≥'], [/\\ne(q)?\b/g, '≠'], [/\\approx\b/g, '≈'],
    [/\\equiv\b/g, '≡'], [/\\to\b/g, '→'], [/\\rightarrow\b/g, '→'], [/\\leftarrow\b/g, '←'],
    [/\\implies\b/g, '⇒'], [/\\iff\b/g, '⇔'], [/\\infty\b/g, '∞'], [/\\int\b/g, '∫'],
    [/\\iint\b/g, '∬'], [/\\iiint\b/g, '∭'], [/\\oint\b/g, '∮'], [/\\sum\b/g, '∑'],
    [/\\prod\b/g, '∏'], [/\\partial\b/g, '∂'], [/\\nabla\b/g, '∇'], [/\\cdot\b/g, '·']
  ];
  symMap.forEach(([pattern, repl]) => { s = s.replace(pattern, repl); });

  // 11. Standard mathematical functions & linear algebra commands
  s = s.replace(/\\(det|dim|rank|ker|nullity|trace|tr|span|diag|null|range)\b/gi, "$1");
  s = s.replace(/\\(sin|cos|tan|cot|sec|csc|sinh|cosh|tanh|ln|log|exp|lim|max|min|sup|inf|arg|deg)\b/g, "$1");

  // Dashes: Gram--Schmidt -> Gram–Schmidt
  s = s.replace(/--/g, '–');

  // Spacing commands
  s = s.replace(/\\\s+/g, ' ');
  s = s.replace(/\\,/g, ' ');
  s = s.replace(/\\;/g, ' ');
  s = s.replace(/\\:/g, ' ');
  s = s.replace(/\\quad/g, '   ');
  s = s.replace(/\\qquad/g, '     ');
  s = s.replace(/~/g, ' ');

  // Integrals/summations with sub and sup: e.g. \int_{-\infty}^\infty or ∫_{-∞}^{∞}
  s = s.replace(/∫_\{([^}]+)\}\^\{([^}]+)\}/g, "∫($1 to $2) ");
  s = s.replace(/∫_\{([^}]+)\}\^(\S+)/g, "∫($1 to $2) ");
  s = s.replace(/∫_(\S+)\^\{([^}]+)\}/g, "∫($1 to $2) ");
  s = s.replace(/∫_(\S+)\^(\S+)/g, "∫($1 to $2) ");
  s = s.replace(/∑_\{([^}]+)\}\^\{([^}]+)\}/g, "∑($1 to $2) ");

  // Roots and text wrappers before fractions
  s = s.replace(/\\sqrt\[([^\]]+)\]\{([^{}]+)\}/g, "ⁿ√($2)");
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, "√($1)");
  s = s.replace(/\\vec\{([^{}]+)\}/g, "$1");
  s = s.replace(/\\text\{([^{}]+)\}/g, "$1");
  s = s.replace(/\\mathbf\{([^{}]+)\}/g, "$1");
  s = s.replace(/\\math(it|bf|rm|sf|tt)\{([^{}]+)\}/g, "$2");

  // Inline exponents before fractions (e.g. b^2 -> b², x^n -> xⁿ)
  s = s.replace(/\^([0-9a-zA-Z+\-])/g, (_, c) => supMap[c] || `^${c}`);

  // Fractions: \frac{a}{b} -> (a / b)
  s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1 / $2)");
  s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1 / $2)"); // 2nd pass for nested

  // HTML sup/sub
  s = s.replace(/<sup[^>]*>(.*?)<\/sup>/gi, (_, c) => toSup(c));
  s = s.replace(/<sub[^>]*>(.*?)<\/sub>/gi, (_, c) => toSub(c));

  // LaTeX superscripts: e.g. e^{-x^2/2} -> e^(-x²/2) or x^{2} -> x²
  s = s.replace(/\^\{([^{}]+)\}/g, (_, inner) => {
    const cleanInner = inner.replace(/\^2/g, '²').replace(/\^3/g, '³').replace(/\^([0-9a-zA-Z])/g, (_, n) => supMap[n] || n);
    if (/^[0-9a-zA-Z+\- ]+$/.test(cleanInner)) {
      return toSup(cleanInner);
    }
    return `^(${cleanInner})`;
  });

  // LaTeX subscripts: e.g. x_{1} -> x₁ or a_{ij} -> aᵢⱼ or u_1, v_1
  s = s.replace(/([a-zA-Z])_\{([0-9a-zA-Z+\-]+)\}/g, (_, v, inner) => `${v}${toSub(inner)}`);
  s = s.replace(/([a-zA-Z])_([0-9a-zA-Z])/g, (_, v, c) => `${v}${subMap[c] || `_${c}`}`);
  s = s.replace(/_\{([^{}]+)\}/g, (_, inner) => {
    if (/^[0-9aehijouvrx+\- ]+$/.test(inner)) {
      return toSub(inner);
    }
    return `_(${inner})`;
  });
  s = s.replace(/_([0-9aehijouvrx+\-])/g, (_, c) => subMap[c] || `_${c}`);

  // Clean brackets and spacing
  s = s.replace(/\\left|\\right/g, '');

  // Strip any leftover backslash commands outside of matrix tokens
  s = s.replace(/\\([a-zA-Z]+)/g, (m, cmd) => {
    if (/^MATRIX/i.test(cmd) || /^ENDMATRIX/i.test(cmd)) return m;
    return '';
  });

  // Strip lonely backslashes (e.g. trailing backslash before space, period, or line end)
  s = s.replace(/\\(?=\s|[.,;:?!)]|$)/g, '');

  // Strip braces outside matrix tokens
  s = s.replace(/[{}]/g, '');

  // Restore set braces
  s = s.replace(/__LBRACE__/g, "{");
  s = s.replace(/__RBRACE__/g, "}");

  // Mathematical tuple spacing: (1,2,4) -> (1, 2, 4)
  s = s.replace(/\(([0-9\-+.]+),([0-9\-+.]+)/g, "($1, $2");
  s = s.replace(/,([0-9\-+.]+)/g, ", $1");
  // Variable equals spacing: v₁=(1, 2, 4) -> v₁ = (1, 2, 4), u=(u₁, u₂) -> u = (u₁, u₂)
  s = s.replace(/([a-zA-Z][₀₁₂₃₄₅₆₇₈₉0-9]?)\s*=\s*([a-zA-Z0-9(\[{])/g, "$1 = $2");
  // Clean spaces around commas: ',v₂=' -> ', v₂ = '
  s = s.replace(/,([a-zA-Z])/g, ", $1");
  // Quadratic form / polynomial spacing: x²+4xy+y² -> x² + 4xy + y², 2y - z, x - y
  s = s.replace(/([a-zA-Z0-9⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ₀₁₂₃₄₅₆₇₈₉\)])\s*\+\s*([a-zA-Z0-9({])/g, "$1 + $2");
  s = s.replace(/([0-9⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ₀₁₂₃₄₅₆₇₈₉])\s*-\s*([a-zA-Z0-9])/g, "$1 - $2");
  s = s.replace(/([a-zA-Z])\s*-\s*([0-9])/g, "$1 - $2");
  s = s.replace(/([a-zA-Z][₀₁₂₃₄₅₆₇₈₉]?)\s*-\s*([a-zA-Z][₀₁₂₃₄₅₆₇₈₉]?)(?!\w)/g, "$1 - $2");
  // Linear transformation mapping spacing: T: -> T :
  s = s.replace(/\b([A-Za-z])\s*:\s*([ℝR])/g, "$1 : $2");
  // Equation operators: (x1, y1)+(x2, y2)=(x1+x2, y1+y2) -> (x₁, y₁) + (x₂, y₂) = (x₁ + x₂, y₁ + y₂)
  s = s.replace(/\)\s*=\s*\(/g, ") = (");
  s = s.replace(/\)\s*\+\s*\(/g, ") + (");
  // Set spacing: V={ -> V = {
  s = s.replace(/=\s*\{/g, "= { ");
  s = s.replace(/\{\s*/g, "{ ");
  s = s.replace(/\s*\}/g, " }");
  s = s.replace(/\|\s*([a-zA-Z])/g, "| $1");
  s = s.replace(/([a-zA-Z0-9])\s*\|/g, "$1 |");

  // Clean space before punctuation: 'matrix .' -> 'matrix.'
  s = s.replace(/\s+([.,;:?!])/g, "$1");
  // Ensure space after punctuation when followed by words: '.Find' -> '. Find'
  s = s.replace(/([.,;:?!])([A-Za-z])/g, "$1 $2");
  // Attach punctuation across line breaks so lone '.' or '?' never appears on a separate line
  s = s.replace(/\s*\r?\n\s*([.,;:?!]+)(?=\s|$)/g, "$1 ");

  // Collapse multiple spaces
  s = s.replace(/[ \t]+/g, ' ');

  let cleaned = s
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, "");

  let result = decodeHtmlEntities(cleaned).trim();

  // Restore untouched preserved matrices
  for (let i = 0; i < preservedMatrices.length; i++) {
    result = result.replace(`@@MATTOKEN${i}@@`, preservedMatrices[i]);
  }

  // Restore untouched preserved diagram images
  for (let i = 0; i < preservedImages.length; i++) {
    result = result.replace(`@@IMGTOKEN${i}@@`, `\n__EMBED_IMAGE__${preservedImages[i]}__END_EMBED_IMAGE__\n`);
  }

  return result;
}

function getRomanNumeral(idx) {
  const romans = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];
  return romans[idx] || String(idx + 1);
}

/**
 * Re-inject original embedded diagram image URIs into a scrutiny report's suggestedCorrection HTML
 * when ScrutinyWorkbench stripped them to `src="" data-diagram="true"` to keep report docs under 1MB.
 */
function mergeSuggestedCorrectionWithImages(originalHtml, suggestedHtml) {
  if (!suggestedHtml || !String(suggestedHtml).trim()) return originalHtml || "";
  const orig = String(originalHtml || "");
  const sugg = String(suggestedHtml);

  // Extract valid image sources from the original question HTML in order
  const origSrcs = [];
  orig.replace(/<img[^>]*src=["']([^"']+)["'][^>]*>/gi, (_, src) => {
    if (src && (src.startsWith("data:") || /^https?:\/\//i.test(src) || src.includes(";base64,"))) {
      origSrcs.push(src);
    }
    return "";
  });

  if (origSrcs.length === 0) return sugg;

  let imgIdx = 0;
  return sugg.replace(/<img([^>]*)>/gi, (fullTag, attrs) => {
    const srcMatch = attrs.match(/src=["']([^"']*)["']/i);
    const curSrc = srcMatch ? srcMatch[1].trim() : "";
    if (!curSrc && imgIdx < origSrcs.length) {
      const replacementSrc = origSrcs[imgIdx++];
      if (srcMatch) {
        return `<img${attrs.replace(/src=["'][^"']*["']/i, `src="${replacementSrc}"`)}>`;
      }
      return `<img src="${replacementSrc}"${attrs}>`;
    }
    if (curSrc) imgIdx++;
    return fullTag;
  });
}

function formatQuestionStatement(q, isOptionB = false, scopeList = []) {
  const normKey = (str) => String(str || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  const formatRomanLabel = (lbl, idx) => {
    let raw = (lbl || getRomanNumeral(idx)).trim();
    raw = raw.replace(/[().]+/g, '').trim();
    return `(${raw}).`;
  };

  if (isOptionB) {
    const hasSplitB = q.isSplitOptionB && Array.isArray(q.subPartsOptionB) && q.subPartsOptionB.length > 0;
    if (hasSplitB) {
      const lines = q.subPartsOptionB.map((sp, idx) => {
        const subLbl = formatRomanLabel(sp.label, idx);
        let spText = sp.text || "";
        const subKey = normKey(`${q.qNo}b ${subLbl}`);
        const foundSp = scopeList.find(item => {
          const ik = normKey(item.qNo);
          return ik === subKey || (ik.includes(`${q.qNo}b`) && ik.endsWith(normKey(subLbl)));
        });
        if (foundSp?.suggestedCorrection && foundSp.suggestedCorrection.trim()) {
          spText = mergeSuggestedCorrectionWithImages(spText, foundSp.suggestedCorrection);
        }
        return `${subLbl} ${stripHtmlToText(spText)}`;
      });
      return lines.join('\n').trim();
    }

    // Single Question Option B
    let qText = q.optionB || "";
    const targetKey = normKey(`${q.qNo}b`);
    const found = scopeList.find(item => {
      const ik = normKey(item.qNo);
      return ik === targetKey || ik === `q${targetKey}`;
    });
    if (found?.suggestedCorrection && found.suggestedCorrection.trim()) {
      qText = mergeSuggestedCorrectionWithImages(qText, found.suggestedCorrection);
    }
    return stripHtmlToText(qText);
  }

  // Option A / Main Question
  const hasSplitA = q.isSplit && Array.isArray(q.subParts) && q.subParts.length > 0;
  if (hasSplitA) {
    const lines = q.subParts.map((sp, idx) => {
      const subLbl = formatRomanLabel(sp.label, idx);
      let spText = sp.text || "";
      const subKey = normKey(`${q.qNo}a ${subLbl}`);
      const foundSp = scopeList.find(item => {
        const ik = normKey(item.qNo);
        return ik === subKey || (ik.includes(`${q.qNo}a`) && ik.endsWith(normKey(subLbl)));
      });
      if (foundSp?.suggestedCorrection && foundSp.suggestedCorrection.trim()) {
        spText = mergeSuggestedCorrectionWithImages(spText, foundSp.suggestedCorrection);
      }
      return `${subLbl} ${stripHtmlToText(spText)}`;
    });
    return lines.join('\n').trim();
  }

  // Single Question / Option A
  let qText = q.text || q.questionText || "";
  const isPartB = q.qNo >= 11 || (q.optionB !== undefined);
  const targetKey = isPartB ? normKey(`${q.qNo}a`) : normKey(`${q.qNo}`);
  const found = scopeList.find(item => {
    const ik = normKey(item.qNo);
    return ik === targetKey || ik === `q${targetKey}`;
  });
  if (found?.suggestedCorrection && found.suggestedCorrection.trim()) {
    qText = mergeSuggestedCorrectionWithImages(qText, found.suggestedCorrection);
  }
  return stripHtmlToText(qText);
}

export const formatSemesterDisplay = (sem) => {
  if (!sem) return "Second / Fourth Semester";
  const s = String(sem).trim();
  const numMap = {
    "1": "First Semester", "I": "First Semester",
    "2": "Second Semester", "II": "Second Semester",
    "3": "Third Semester", "III": "Third Semester",
    "4": "Fourth Semester", "IV": "Fourth Semester",
    "5": "Fifth Semester", "V": "Fifth Semester",
    "6": "Sixth Semester", "VI": "Sixth Semester",
    "7": "Seventh Semester", "VII": "Seventh Semester",
    "8": "Eighth Semester", "VIII": "Eighth Semester",
  };
  if (numMap[s.toUpperCase()]) return numMap[s.toUpperCase()];

  const allNums = s.match(/[1-8]/g);
  if (allNums && allNums.length > 1) {
    const words = Array.from(new Set(allNums)).map(n => numMap[n].replace(" Semester", ""));
    return `${words.join(" / ")} Semester`;
  }

  const matchNum = s.match(/\b([1-8])\b/) || s.match(/([1-8])/);
  if (matchNum && numMap[matchNum[1]]) return numMap[matchNum[1]];

  const romanMatch = s.match(/\b(VIII|VII|VI|IV|V|III|II|I)\b/i);
  if (romanMatch && numMap[romanMatch[1].toUpperCase()]) return numMap[romanMatch[1].toUpperCase()];

  return s.toLowerCase().includes("semester") ? s : `${s} Semester`;
};

export const resolveOfferingDepartment = (ass) => {
  if (!ass) return "";
  if (ass.offeringDepartment || ass.offeredDepartment || ass.offeredBy) {
    return ass.offeringDepartment || ass.offeredDepartment || ass.offeredBy;
  }
  if (/COMMON/i.test(ass.department || "")) {
    return "";
  }
  return ass.department || "";
};

export const resolveCommonToText = (ass) => {
  if (!ass) return "(Common to all branches)";
  if (/COMMON\s*\(/i.test(ass.department || "")) {
    const match = (ass.department || "").match(/COMMON\s*\(([^)]+)\)/i);
    const branches = match ? match[1].trim() : "";
    return branches ? `(Common to: ${branches})` : "(Common to all branches)";
  }
  if (ass.isCommon || ass.branchNote) {
    return ass.branchNote
      ? (ass.branchNote.startsWith("(") ? ass.branchNote : `(${ass.branchNote})`)
      : "(Common to all branches)";
  }
  if (ass.departments && ass.departments.length > 1) {
    return `(Common to: ${ass.departments.join(", ")})`;
  }
  return "(Common to all branches)";
};

export function mapPaperToDocxData(assignment, paper, overrides = {}) {
  const sections = paper?.sections || [];
  const secA = sections.find(s => s.name?.toUpperCase().includes("A") || s.id?.includes("A")) || sections[0];
  const secB = sections.find(s => s.name?.toUpperCase().includes("B") || s.id?.includes("B")) || sections[1];

  const scrutinyRep = overrides.scrutinyReport || assignment?.scrutinyReport || null;
  const currentSet = (overrides.setChoice || "setA").toLowerCase();

  // STRICT SET ISOLATION:
  // When downloading Set A, use scrutinyRep.setA.
  // When downloading Set B, use scrutinyRep.setB.
  // Option (b) is an either-or choice within the same paper, NEVER a selector for Set B!
  const scopeList = currentSet === "setb"
    ? (scrutinyRep?.setB || [])
    : (scrutinyRep?.setA || []);

  const normKey = (str) => String(str || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  const formatRomanLabel = (lbl, idx) => {
    let raw = (lbl || getRomanNumeral(idx)).trim();
    raw = raw.replace(/[().]+/g, '').trim();
    return `(${raw}).`;
  };

  const resolveQ = (q, qNoRaw, isOptB = false, defaultCoParam = "CO1") => {
    const isSplit = isOptB
      ? (q.isSplitOptionB && Array.isArray(q.subPartsOptionB) && q.subPartsOptionB.length > 0)
      : (q.isSplit && Array.isArray(q.subParts) && q.subParts.length > 0);

    const defaultCo = isOptB ? (q.optionBCo || q.co || defaultCoParam) : (q.co || defaultCoParam);
    const defaultKL = isOptB
      ? (q.bloomOptionB || q.optionBBlooms || q.blooms || q.bloom || q.kLevel || "K2")
      : (q.blooms || q.bloom || q.kLevel || "K1");

    let subPartsList = null;
    let introText = "";

    if (isSplit) {
      const rawSubParts = isOptB ? q.subPartsOptionB : q.subParts;
      introText = "";
      subPartsList = rawSubParts.map((sp, idx) => {
        const subLbl = formatRomanLabel(sp.label, idx);
        let spText = sp.text || "";
        const subKey = normKey(`${q.qNo}${isOptB ? 'b' : 'a'} ${subLbl}`);
        const foundSp = scopeList.find(item => {
          const ik = normKey(item.qNo);
          return ik === subKey || (ik.includes(`${q.qNo}${isOptB ? 'b' : 'a'}`) && ik.endsWith(normKey(subLbl)));
        });
        if (foundSp?.suggestedCorrection && foundSp.suggestedCorrection.trim()) {
          spText = mergeSuggestedCorrectionWithImages(spText, foundSp.suggestedCorrection);
        }
        let spKl = sp.bloom || sp.blooms || sp.kLevel || sp.kl || defaultKL;
        if (foundSp?.suggestedKLevel || foundSp?.suggestedBloom || foundSp?.bloom) {
          spKl = foundSp.suggestedKLevel || foundSp.suggestedBloom || foundSp.bloom;
        }
        const spCo = sp.co || sp.courseOutcome || defaultCo;
        const spMarks = sp.marks || Math.round(16 / rawSubParts.length);

        return {
          label: subLbl,
          text: stripHtmlToText(spText),
          marks: String(spMarks),
          k_level: String(spKl).replace(/^KL/i, "K"),
          co: spCo
        };
      });
    }

    let qText = formatQuestionStatement(q, isOptB, scopeList);
    let kL = defaultKL;
    const targetKey = normKey(qNoRaw);
    const found = scopeList.find(item => {
      const ik = normKey(item.qNo);
      return ik === targetKey || ik === `q${targetKey}`;
    });
    if (found) {
      if (found.suggestedKLevel || found.suggestedBloom || found.bloom) {
        kL = found.suggestedKLevel || found.suggestedBloom || found.bloom;
      }
    }
    kL = String(kL).replace(/^KL/i, "K");

    return {
      qText,
      kL,
      hasSubParts: isSplit,
      intro: introText,
      subParts: subPartsList
    };
  };

  const secAQuestions = secA?.questions || [];
  const isSinglePartEitherOr = Boolean(
    secA &&
    !secB &&
    secAQuestions.some((q) => q.optionB !== undefined || q.type === "either_or")
  );

  const buildEitherOrList = (questionsList, startQNo = 11, defaultMarks = 16) => {
    const list = [];
    questionsList.forEach((q, idx) => {
      const qNo = q.qNo || (idx + startQNo);
      const isEitherOr = q.optionB !== undefined || q.type === "either_or";
      const defaultCo = idx === 0 ? "CO1" : idx === 1 ? "CO2" : idx === 2 ? "CO3" : idx === 3 ? "CO4" : "CO5";

      if (isEitherOr) {
        const qA = resolveQ(q, `${qNo}a`, false, defaultCo);
        const qB = resolveQ(q, `${qNo}b`, true, defaultCo);
        list.push({
          q_no: `${qNo}(a).`,
          question: qA.qText,
          marks: String(q.marks || defaultMarks),
          k_level: qA.kL || "K2",
          co: q.co || defaultCo,
          is_or: false,
          hasSubParts: qA.hasSubParts,
          intro: qA.intro,
          subParts: qA.subParts
        });
        list.push({ is_or: true });
        list.push({
          q_no: `${qNo}(b).`,
          question: qB.qText,
          marks: String(q.optionBMarks || q.marks || defaultMarks),
          k_level: qB.kL || "K2",
          co: q.optionBCo || q.co || defaultCo,
          is_or: false,
          hasSubParts: qB.hasSubParts,
          intro: qB.intro,
          subParts: qB.subParts
        });
      } else {
        const single = resolveQ(q, String(qNo), false, defaultCo);
        list.push({
          q_no: `${qNo}.`,
          question: single.qText,
          marks: String(q.marks || defaultMarks),
          k_level: single.kL || "K2",
          co: q.co || defaultCo,
          is_or: false,
          hasSubParts: single.hasSubParts,
          intro: single.intro,
          subParts: single.subParts
        });
      }
    });
    return list;
  };

  let partA = [];
  let partB = [];
  let partAHeading = "";

  if (isSinglePartEitherOr) {
    const qCount = secAQuestions.length || 5;
    const qMarks = Number(secAQuestions[0]?.marks) || 20;
    const totalMarks = qCount * qMarks;
    partAHeading = `PART – A  (${qCount} × ${qMarks} = ${totalMarks} Marks)`;
    partB = buildEitherOrList(secAQuestions, 1, qMarks);
  } else {
    partA = secAQuestions.map((q, idx) => {
      const qNo = q.qNo || (idx + 1);
      const defaultCoA = idx < 2 ? "CO1" : idx < 4 ? "CO2" : idx < 6 ? "CO3" : idx < 8 ? "CO4" : "CO5";
      const res = resolveQ(q, String(qNo), false, defaultCoA);
      return {
        q_no: `${qNo}.`,
        question: res.qText,
        unit: q.unit || "",
        marks: String(q.marks || 2),
        k_level: res.kL || (idx % 2 === 0 ? "K1" : "K2"),
        co: q.co || defaultCoA
      };
    });
    partB = buildEitherOrList(secB?.questions || [], 11, 16);
  }

  const formattedSemester = formatSemesterDisplay(overrides.semester || assignment.semester || assignment.sem);
  const offeringDept = overrides.offeringDepartment !== undefined ? overrides.offeringDepartment : (overrides.offering_department || resolveOfferingDepartment(assignment));
  const qpCode = overrides.qpCode !== undefined ? overrides.qpCode : (overrides.qp_code || assignment.qpCode || assignment.subjectCode || "");
  const commonToText = overrides.commonTo || resolveCommonToText(assignment);
  const currentExamSession = overrides.examSession || overrides.exam_session || assignment.examSession || assignment.session || "Nov./Dec. 2026";

  return {
    semester: formattedSemester,
    department: offeringDept,
    offering_department: offeringDept,
    qp_code: qpCode,
    qpCode: qpCode,
    exam_session: currentExamSession,
    examSession: currentExamSession,
    common_to: commonToText,
    subject_code_name: `${assignment.subjectCode} - ${assignment.subjectTitle || assignment.subjectName || ""}`,
    regulation: String(assignment.regulation || "2021").replace(/[^\d]/g, "") || "2021",
    is_single_part_either_or: isSinglePartEitherOr,
    part_a_heading: partAHeading,
    part_a: partA,
    part_b: partB
  };
}
