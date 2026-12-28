import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadActiveServicePack } from '../src/services/packLoader';
import {
  commitPendingProposal,
  createInitialCaseState,
  projectCaseState,
  runTextTurn,
} from '../src/domain/engine';
import { renderCasePdfBuffer } from '../src/print/pdfGenerator';

async function main() {
  const mod = loadActiveServicePack({ packMode: 'demo' });
  const artifactsDir = path.resolve(process.cwd(), 'artifacts');
  mkdirSync(artifactsDir, { recursive: true });

  // 1. Fictional Worked Referral Case (Class 10 + 8 years stay + interrupted from no papers to 2 years bills)
  let s1 = createInitialCaseState(mod, 'en');
  s1 = runTextTurn(
    mod,
    s1,
    'Delhi mein widow pension ke liye apply karna hai. Birth certificate nahi hai, par dasvi ka certificate hai.',
    'T01',
  ).state;
  s1 = runTextTurn(mod, s1, 'Aath saal se Delhi mein hoon.', 'T02').state;
  s1 = commitPendingProposal(mod, s1, s1.pending!.id, 'T03');
  s1 = runTextTurn(mod, s1, 'Mere paas koi bhi rehne ka kaagaz nahi hai.', 'T04').state;
  s1 = commitPendingProposal(mod, s1, s1.pending!.id, 'T05');
  s1 = runTextTurn(mod, s1, 'Rukiye, do saal ke bijli ke bills mil gaye.', 'T06').state;
  s1 = commitPendingProposal(mod, s1, s1.pending!.id, 'T07');

  const referralProj = projectCaseState(mod, s1, true);
  const referralPdf = await renderCasePdfBuffer(mod, referralProj);
  writeFileSync(path.join(artifactsDir, 'sample-mock-referral.pdf'), referralPdf.pdfBuffer);
  writeFileSync(path.join(artifactsDir, 'sample-mock-referral.html'), referralPdf.html, 'utf8');

  // 2. Fictional Complete Mock Summary Case (7 years stay + 5 years rent agreements + all 8 core items)
  let s2 = createInitialCaseState(mod, 'hi');
  s2 = runTextTurn(
    mod,
    s2,
    'Delhi widow pension ka naya form bharna hai. Yahan saat saal ho gaye. Last five years ke saare rent agreements hain.',
    'T01',
  ).state;
  s2 = commitPendingProposal(mod, s2, s2.pending!.id, 'T02');
  s2 = runTextTurn(
    mod,
    s2,
    'Aadhaar card hai, birth certificate hai, death certificate bhi. Photo aur income declaration ready hain.',
    'T03',
  ).state;
  s2 = runTextTurn(
    mod,
    s2,
    'Delhi ka single account hai, Aadhaar linked hai aur poore saal ka statement bhi hai.',
    'T04',
  ).state;

  const summaryProj = projectCaseState(mod, s2, true);
  const summaryPdf = await renderCasePdfBuffer(mod, summaryProj);
  writeFileSync(path.join(artifactsDir, 'sample-mock-summary.pdf'), summaryPdf.pdfBuffer);
  writeFileSync(path.join(artifactsDir, 'sample-mock-summary.html'), summaryPdf.html, 'utf8');

  console.log(
    `Generated sample PDFs [renderer=${referralPdf.renderer}]:`,
    `sample-mock-referral.pdf (${referralPdf.pdfBuffer.byteLength} bytes),`,
    `sample-mock-summary.pdf (${summaryPdf.pdfBuffer.byteLength} bytes)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
