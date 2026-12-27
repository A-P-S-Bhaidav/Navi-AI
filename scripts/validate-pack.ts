import { loadActiveServicePack } from '../src/services/packLoader';

function main() {
  const mod = loadActiveServicePack();
  console.log(
    `PASS Pack validated: ${mod.pack.id}@${mod.pack.version} [mode=${mod.pack.mode}]`,
  );
  console.log(
    `  Documents: ${mod.pack.documents.length} | Passages: ${mod.pack.passages.length} | Checklist rows: ${mod.pack.checklist.length} | Actions: ${mod.pack.residenceActions.length}`,
  );
  console.log(`  SHA-256 Checksum: ${mod.checksum}`);
}

main();
