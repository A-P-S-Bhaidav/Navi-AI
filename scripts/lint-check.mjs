// Static lint & policy guardrails check for Navi AI
// Verifies:
// 1. No emoji characters anywhere in src/ (Section 4.4)
// 2. No third-party font CDNs or analytics scripts in src/ (Section 4.1)
// 3. No localStorage / IndexedDB usage for transcripts or session facts (Section 6.1)
// 4. No "Ek Sawaal" brand string accidentally surfaced in src/ UI (renamed to Navi AI)

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const SRC_DIR = path.resolve(process.cwd(), 'src');

// Match Extended_Pictographic emoji while allowing standard punctuation, arrows, and Devanagari
const EMOJI_REGEX = /\p{Extended_Pictographic}/u;
const FORBIDDEN_PATTERNS = [
  { pattern: /fonts\.googleapis\.com|fonts\.gstatic\.com/i, reason: 'Third-party font CDN forbidden' },
  { pattern: /googletagmanager|google-analytics|mixpanel|hotjar|posthog/i, reason: 'Remote analytics/replay forbidden' },
  { pattern: /localStorage\.setItem|indexedDB\.open/i, reason: 'Persistent browser storage forbidden for applicant state' },
  { pattern: /\bEk Sawaal\b/i, reason: 'Brand must be Navi AI instead of Ek Sawaal' },
];

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      files.push(...walk(full));
    } else if (/\.(ts|tsx|css|json)$/.test(entry)) {
      files.push(full);
    }
  }
  return files;
}

let failures = 0;
for (const file of walk(SRC_DIR)) {
  const content = readFileSync(file, 'utf8');
  const rel = path.relative(process.cwd(), file);

  if (EMOJI_REGEX.test(content)) {
    console.error(`[LINT FAIL] Emoji found in ${rel}`);
    failures++;
  }

  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.pattern.test(content)) {
      console.error(`[LINT FAIL] ${rule.reason} in ${rel}`);
      failures++;
    }
  }
}

if (failures > 0) {
  process.exit(1);
}
console.log('PASS static policy & hygiene lint checks across src/.');
