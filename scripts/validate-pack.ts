import { loadActiveServicePack, loadBundledPackFile } from '../src/services/packLoader';

function printModule(label: string, mod: ReturnType<typeof loadActiveServicePack>) {
  console.log(
    `PASS [${label}] Pack validated: ${mod.pack.id}@${mod.pack.version} [mode=${mod.pack.mode}, synthetic=${mod.metadata.isSyntheticFictional}]`,
  );
  console.log(
    `  Documents: ${mod.pack.documents.length} | Passages: ${mod.pack.passages.length} | Checklist rows: ${mod.pack.checklist.length} | Actions: ${mod.pack.residenceActions.length}`,
  );
  console.log(`  SHA-256 Checksum: ${mod.checksum}`);
}

function main() {
  const active = loadActiveServicePack();
  printModule('active', active);

  const packMode = (process.env.PACK_MODE ?? 'demo').trim();
  if (packMode !== 'approved') {
    const passport = loadBundledPackFile('in-passport-adult-fresh.json', ['reviewed']);
    const pan = loadBundledPackFile('in-pan-individual-correction.json', ['reviewed']);
    const river = loadBundledPackFile('river-library-synthetic.json', ['synthetic']);
    printModule('bundled:passport', passport);
    printModule('bundled:pan', pan);
    printModule('bundled:river-library', river);
  }
}

main();
