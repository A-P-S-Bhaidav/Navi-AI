import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { LoadedServiceModule } from '@/services/packLoader';
import { resolveCitations } from '@/services/sourceResolver';
import type { CaseProjection } from '@/domain/types';

export function escapeHtml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let cachedFontFaceCss: string | null = null;

function loadEmbeddedLocalFontsCss(): string {
  if (cachedFontFaceCss !== null) return cachedFontFaceCss;
  const parts: string[] = [];

  const interPath = path.resolve(
    process.cwd(),
    'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
  );
  if (existsSync(interPath)) {
    const b64 = readFileSync(interPath).toString('base64');
    parts.push(
      `@font-face { font-family: 'InterLocal'; font-style: normal; font-weight: 400 700; src: url(data:font/woff2;base64,${b64}) format('woff2'); }`,
    );
  }

  const devaPath = path.resolve(
    process.cwd(),
    'node_modules/@fontsource-variable/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-wght-normal.woff2',
  );
  if (existsSync(devaPath)) {
    const b64 = readFileSync(devaPath).toString('base64');
    parts.push(
      `@font-face { font-family: 'NotoDevaLocal'; font-style: normal; font-weight: 400 700; src: url(data:font/woff2;base64,${b64}) format('woff2'); }`,
    );
  }

  cachedFontFaceCss = parts.join('\n');
  return cachedFontFaceCss;
}

/**
 * Generates self-contained, strictly escaped A4 print HTML (Section 4.3 Print/PDF).
 * Ink on light paper, 15mm A4 margins, 11pt body, small yellow rule, zero scripts or remote URLs.
 */
export function buildEscapedPrintHtml(
  mod: LoadedServiceModule,
  projection: CaseProjection,
  generatedAtIso: string,
): string {
  const isHi = projection.locale === 'hi';
  const fontCss = loadEmbeddedLocalFontsCss();

  const allSourceIds = new Set<string>(projection.activeSourceIds);
  for (const row of projection.checklist) {
    for (const sid of row.sourceIds) allSourceIds.add(sid);
  }
  const citations = resolveCitations(mod, [...allSourceIds], projection.locale);

  const outputLabel =
    projection.currentOutput === 'mock_summary'
      ? isHi
        ? 'तैयारी सारांश (Mock Preparation Summary)'
        : 'Mock Preparation Summary'
      : projection.currentOutput === 'mock_referral'
        ? isHi
          ? 'कार्यालय स्पष्टीकरण ड्राफ़्ट (Referral Draft)'
          : 'District Office Clarification Draft'
        : isHi
          ? 'अधूरी तैयारी सूची (Incomplete Preparation Draft)'
          : 'Incomplete Preparation Inventory';

  const serviceTitle = isHi ? projection.serviceTitleHi : projection.serviceTitleEn;
  const noticeText = isHi ? projection.noticeHi : projection.noticeEn;
  const demoNotice =
    projection.mode === 'demo'
      ? isHi
        ? 'सार्वजनिक विकास उदाहरण (Public example — गैर-आधिकारिक काल्पनिक केस)'
        : 'Public development example (Fictional case — not an official government form)'
      : '';

  const factsRowsHtml =
    projection.reportedFacts.length > 0
      ? projection.reportedFacts
          .map(
            (f) => `
          <tr>
            <th scope="row">${escapeHtml(isHi ? f.labelHi : f.labelEn)}</th>
            <td>${escapeHtml(isHi ? f.valueHi : f.valueEn)}</td>
          </tr>`,
          )
          .join('')
      : `<tr><td colspan="2">${escapeHtml(isHi ? 'कोई तथ्य दर्ज नहीं' : 'No reported facts yet')}</td></tr>`;

  const checklistRowsHtml = projection.checklist
    .map((row) => {
      const label = isHi ? row.labelHi : row.labelEn;
      const status = isHi ? row.statusLabelHi : row.statusLabelEn;
      const note = isHi ? row.noteHi : row.noteEn;
      return `
        <tr>
          <td>
            <strong>${escapeHtml(label)}</strong>
            ${note ? `<div class="note">${escapeHtml(note)}</div>` : ''}
          </td>
          <td class="status-cell">${escapeHtml(status)}</td>
          <td class="refs-cell">${escapeHtml(row.sourceIds.join(', '))}</td>
        </tr>`;
    })
    .join('');

  const officeQ = projection.nextAction.officeQuestionHi;
  const officeQEn = projection.nextAction.officeQuestionEn;

  const citationsHtml = citations
    .map(
      (c, idx) => `
      <li class="source-item">
        <div><strong>[${idx + 1}] ${escapeHtml(c.passageId)} — ${escapeHtml(c.documentTitle)}</strong> (${escapeHtml(c.locator)})</div>
        <div class="excerpt">“${escapeHtml(c.excerpt)}”</div>
        <div class="plain">${escapeHtml(c.explanation)}</div>
      </li>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="${isHi ? 'hi' : 'en'}">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(`Navi AI — ${serviceTitle} (${outputLabel})`)}</title>
  <style>
    ${fontCss}
    @page {
      size: A4 portrait;
      margin: 15mm;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      color: #101010;
      background: #FFFFFF;
      font-family: 'InterLocal', 'NotoDevaLocal', Arial, 'Noto Sans Devanagari', sans-serif;
      font-size: 11pt;
      line-height: 1.55;
    }
    header {
      border-bottom: 2px solid #101010;
      padding-bottom: 10pt;
      margin-bottom: 14pt;
    }
    .brand-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      font-size: 9.5pt;
      margin-bottom: 6pt;
    }
    .brand {
      font-weight: 700;
      font-size: 13pt;
      letter-spacing: -0.02em;
    }
    .signal-rule {
      height: 4pt;
      width: 48pt;
      background: #FFDA20;
      margin: 6pt 0;
    }
    h1 {
      font-size: 17pt;
      line-height: 1.3;
      margin: 4pt 0;
    }
    h2 {
      font-size: 12.5pt;
      line-height: 1.35;
      margin: 16pt 0 6pt;
      border-bottom: 1px solid #10101040;
      padding-bottom: 3pt;
      break-after: avoid;
    }
    .meta-box {
      border: 1px solid #10101045;
      padding: 8pt 10pt;
      font-size: 9.5pt;
      margin-bottom: 14pt;
      background: #F8F7F2;
    }
    .action-box {
      border-left: 5pt solid #FFDA20;
      background: #F8F7F2;
      border-top: 1px solid #10101030;
      border-right: 1px solid #10101030;
      border-bottom: 1px solid #10101030;
      padding: 10pt 12pt;
      margin: 12pt 0;
      break-inside: avoid;
    }
    .question-quote {
      font-size: 12.5pt;
      font-weight: 600;
      margin: 6pt 0;
      line-height: 1.45;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 6pt;
      font-size: 10.5pt;
    }
    thead {
      display: table-header-group;
    }
    tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    th, td {
      text-align: left;
      vertical-align: top;
      padding: 6pt 8pt;
      border-bottom: 1px solid #10101028;
    }
    th {
      font-weight: 600;
      width: 36%;
    }
    .status-cell {
      font-weight: 600;
      width: 22%;
    }
    .refs-cell {
      width: 16%;
      font-variant-numeric: tabular-nums;
      font-size: 9.5pt;
    }
    .note {
      font-size: 9.5pt;
      color: #101010CC;
      margin-top: 2pt;
    }
    .sources-list {
      list-style: none;
      padding: 0;
      margin: 6pt 0 0;
      font-size: 9.5pt;
    }
    .source-item {
      margin-bottom: 8pt;
      padding-bottom: 6pt;
      border-bottom: 1px solid #10101020;
      break-inside: avoid;
    }
    .excerpt {
      font-style: italic;
      margin: 2pt 0;
    }
    footer {
      margin-top: 16pt;
      padding-top: 8pt;
      border-top: 1px solid #10101040;
      font-size: 9pt;
    }
  </style>
</head>
<body>
  <header>
    <div class="brand-row">
      <span class="brand">Navi AI</span>
      <span>${escapeHtml(`${projection.packId} · ${projection.packVersion} · Rev ${projection.revision}`)}</span>
    </div>
    <div class="signal-rule"></div>
    <h1>${escapeHtml(`${serviceTitle} — ${outputLabel}`)}</h1>
    <div><strong>${escapeHtml(noticeText)}</strong></div>
    ${demoNotice ? `<div>${escapeHtml(demoNotice)}</div>` : ''}
  </header>

  <section class="meta-box">
    <div><strong>${escapeHtml(isHi ? 'तैयार करने का समय:' : 'Generated at:')}</strong> ${escapeHtml(generatedAtIso)}</div>
    <div><strong>${escapeHtml(isHi ? 'सत्यापन प्राधिकरण:' : 'Verification authority:')}</strong> ${escapeHtml(isHi ? projection.officeNameHi : projection.officeNameEn)}</div>
    <div>${escapeHtml(isHi ? projection.printWarningHi : projection.printWarningEn)}</div>
  </section>

  <section class="action-box">
    <div><strong>${escapeHtml(isHi ? projection.nextAction.overlineHi : projection.nextAction.overlineEn)}</strong></div>
    <div>${escapeHtml(isHi ? projection.nextAction.textHi : projection.nextAction.textEn)}</div>
    ${
      officeQ
        ? `<div class="question-quote" lang="hi">“${escapeHtml(officeQ)}”</div>`
        : ''
    }
    ${
      !isHi && officeQEn
        ? `<div class="note">English meaning: “${escapeHtml(officeQEn)}”</div>`
        : ''
    }
    <div class="note">${escapeHtml(isHi ? 'संदर्भ:' : 'Sources:')} ${escapeHtml(projection.nextAction.sourceIds.join(', '))}</div>
  </section>

  <h2>${escapeHtml(isHi ? '1. आपकी बताई गई जानकारी (स्व-रिपोर्टित)' : '1. Reported Facts (Self-Reported)')}</h2>
  <table>
    <tbody>
      ${factsRowsHtml}
    </tbody>
  </table>

  <h2>${escapeHtml(isHi ? '2. दस्तावेज़ तैयारी सूची' : '2. Personal Document Checklist')}</h2>
  <table>
    <thead>
      <tr>
        <th scope="col">${escapeHtml(isHi ? 'आवश्यकता' : 'Requirement')}</th>
        <th scope="col">${escapeHtml(isHi ? 'स्थिति' : 'Status')}</th>
        <th scope="col">${escapeHtml(isHi ? 'स्रोत' : 'Source')}</th>
      </tr>
    </thead>
    <tbody>
      ${checklistRowsHtml}
    </tbody>
  </table>

  <h2>${escapeHtml(isHi ? '3. प्रमाणित स्रोत उद्धरण' : '3. Source Passages')}</h2>
  <ol class="sources-list">
    ${citationsHtml}
  </ol>

  <footer>
    ${escapeHtml(noticeText)} ${escapeHtml(isHi ? projection.printWarningHi : projection.printWarningEn)}
  </footer>
</body>
</html>`;
}

/**
 * Minimal deterministic fallback PDF-1.4 writer (used ONLY if headless Chromium binary is absent),
 * ensuring `POST /api/v1/case/pdf` still returns a valid selectable PDF stream with an informative note,
 * while headless Chromium is the primary renderer with full Devanagari shaping.
 */
function generateMinimalFallbackPdf(
  projection: CaseProjection,
  generatedAtIso: string,
): Buffer {
  const lines = [
    `Navi AI - ${projection.serviceTitleEn} (${projection.currentOutput})`,
    `Notice: ${projection.noticeEn}`,
    `Pack: ${projection.packId} @ ${projection.packVersion} | Revision: ${projection.revision}`,
    `Generated: ${generatedAtIso}`,
    `Next Step: ${projection.nextAction.textEn}`,
    ...(projection.nextAction.officeQuestionEn
      ? [`Question for Office: "${projection.nextAction.officeQuestionEn}"`]
      : []),
    `Sources: ${projection.nextAction.sourceIds.join(', ')}`,
    '--- Reported Facts ---',
    ...projection.reportedFacts.map((f) => `${f.labelEn}: ${f.valueEn}`),
    '--- Checklist ---',
    ...projection.checklist.map(
      (c) => `${c.labelEn}: ${c.statusLabelEn} [${c.sourceIds.join(', ')}]`,
    ),
    projection.printWarningEn,
  ];

  const escapePdfText = (s: string) =>
    s
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');

  let y = 790;
  const textOps: string[] = ['BT', '/F1 11 Tf'];
  for (const line of lines.slice(0, 42)) {
    textOps.push(`1 0 0 1 45 ${y} Tm (${escapePdfText(line.slice(0, 95))}) Tj`);
    y -= 16;
  }
  textOps.push('ET');
  const streamContent = textOps.join('\n');

  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    `5 0 obj << /Length ${Buffer.byteLength(streamContent, 'ascii')} >>\nstream\n${streamContent}\nendstream\nendobj`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${obj}\n`;
  }
  const xrefStart = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

export async function renderCasePdfBuffer(
  mod: LoadedServiceModule,
  projection: CaseProjection,
  timeoutMs = 10000,
): Promise<{ pdfBuffer: Buffer; renderer: 'chromium' | 'fallback'; html: string }> {
  const generatedAtIso = new Date().toISOString();
  const html = buildEscapedPrintHtml(mod, projection, generatedAtIso);

  try {
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({
      headless: true,
      args: ['--disable-dev-shm-usage', '--no-sandbox'],
      timeout: timeoutMs,
    });
    try {
      const context = await browser.newContext({
        javaScriptEnabled: false, // Scripts strictly disabled!
        offline: true, // Network strictly disabled!
      });
      const page = await context.newPage();
      await page.route('**/*', (route) => route.abort());
      await page.setContent(html, { waitUntil: 'load', timeout: timeoutMs });
      const pdfBytes = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '15mm', right: '15mm', bottom: '15mm', left: '15mm' },
      });
      return {
        pdfBuffer: Buffer.from(pdfBytes),
        renderer: 'chromium',
        html,
      };
    } finally {
      await browser.close();
    }
  } catch {
    return {
      pdfBuffer: generateMinimalFallbackPdf(projection, generatedAtIso),
      renderer: 'fallback',
      html,
    };
  }
}
