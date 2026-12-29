import { OfflineKnowledgeReviewManager } from '../src/knowledge/reviewLedger';

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function main() {
  const cmd = process.argv[2] ?? 'list';
  const ledgerPath = parseArg('--ledger');
  const mgr = new OfflineKnowledgeReviewManager(ledgerPath);

  if (cmd === 'list') {
    const state = mgr.listState();
    console.log(
      `Offline Knowledge Review Ledger — Candidates: ${state.candidates.length} | Reviews: ${state.reviews.length}`,
    );
    for (const [svc, ptr] of Object.entries(state.activePromotedByService)) {
      console.log(`  ACTIVE [${svc}] -> ${ptr.packVersion} (candidate=${ptr.candidateId}, review=${ptr.reviewId})`);
    }
    for (const c of state.candidates) {
      console.log(`  CANDIDATE ${c.candidateId} [${c.serviceId}@${c.proposedVersion}] status=${c.status}`);
    }
    return;
  }

  if (cmd === 'diff') {
    const id = parseArg('--id');
    if (!id) throw new Error('Usage: knowledge-review.ts diff --id <candidateId>');
    const res = mgr.diffCandidate(id);
    console.log(`Diff for ${res.candidate.candidateId} (${res.candidate.serviceId}@${res.candidate.proposedVersion}):`);
    for (const line of res.diffLines) {
      console.log(`  ${line}`);
    }
    return;
  }

  if (cmd === 'promote') {
    const id = parseArg('--id');
    const reviewer = parseArg('--reviewer');
    const scope = parseArg('--scope') ?? 'Reviewed rule update';
    const tests = parseArg('--tests') ?? 'npm test';
    if (!id || !reviewer) {
      throw new Error('Usage: knowledge-review.ts promote --id <candidateId> --reviewer <name> [--tests <ref>]');
    }
    const rev = mgr.promoteCandidate({
      candidateId: id,
      reviewer,
      scopeSummary: scope,
      testSuiteRef: tests,
    });
    console.log(`PROMOTED ${rev.candidateId} -> ${rev.packVersion} (reviewId=${rev.reviewId})`);
    return;
  }

  if (cmd === 'reject') {
    const id = parseArg('--id');
    const reviewer = parseArg('--reviewer');
    const reason = parseArg('--reason') ?? 'Insufficient primary source evidence';
    if (!id || !reviewer) {
      throw new Error('Usage: knowledge-review.ts reject --id <candidateId> --reviewer <name> [--reason <text>]');
    }
    const rev = mgr.rejectCandidate({ candidateId: id, reviewer, reason });
    console.log(`REJECTED ${rev.candidateId} (reviewId=${rev.reviewId})`);
    return;
  }

  if (cmd === 'rollback') {
    const service = parseArg('--service');
    const reviewer = parseArg('--reviewer');
    const reason = parseArg('--reason') ?? 'Operator rollback';
    if (!service || !reviewer) {
      throw new Error('Usage: knowledge-review.ts rollback --service <serviceId> --reviewer <name> [--reason <text>]');
    }
    const rev = mgr.rollbackService({ serviceId: service, reviewer, reason });
    console.log(`ROLLED BACK ${service} -> active=${rev.packVersion} (reviewId=${rev.reviewId})`);
    return;
  }

  throw new Error(`Unknown command "${cmd}". Supported: list | diff | promote | reject | rollback`);
}

main();
