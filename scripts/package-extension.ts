import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

function generateBrandIconPng(size: number): Buffer {
  const png = new PNG({ width: size, height: size });
  const border = Math.max(1, Math.floor(size * 0.12));

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (size * y + x) << 2;
      // #101010 ink background with #FFDA20 yellow geometric "N"
      const inPad = x >= border && x < size - border && y >= border && y < size - border;
      const stroke = Math.max(2, Math.floor(size * 0.16));
      const leftBar = inPad && x < border + stroke;
      const rightBar = inPad && x >= size - border - stroke;
      const normX = (x - border) / Math.max(1, size - 2 * border);
      const normY = (y - border) / Math.max(1, size - 2 * border);
      const diag = inPad && Math.abs(normX - normY) < 0.16;

      const isYellow = leftBar || rightBar || diag;
      png.data[idx] = isYellow ? 0xff : 0x10;
      png.data[idx + 1] = isYellow ? 0xda : 0x10;
      png.data[idx + 2] = isYellow ? 0x20 : 0x10;
      png.data[idx + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

function main() {
  const extDir = path.join(process.cwd(), 'extension');
  const iconsDir = path.join(extDir, 'icons');
  mkdirSync(iconsDir, { recursive: true });

  for (const size of [16, 48, 128]) {
    const outPath = path.join(iconsDir, `icon-${size}.png`);
    writeFileSync(outPath, generateBrandIconPng(size));
  }

  const manifestPath = path.join(extDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    manifest_version: number;
    permissions: string[];
    host_permissions: string[];
    action?: { default_popup?: string };
    side_panel?: { default_path: string };
    background?: { service_worker: string };
    icons: Record<string, string>;
  };

  if (manifest.manifest_version !== 3) {
    throw new Error('Extension must use Manifest V3.');
  }
  if (manifest.action?.default_popup) {
    throw new Error(
      'action.default_popup must NOT be set when using sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).',
    );
  }
  if (manifest.host_permissions.some((h) => h.includes('<all_urls>') || h === '*://*/*')) {
    throw new Error('Broad <all_urls> host permissions are strictly prohibited.');
  }

  for (const rel of [
    manifest.background?.service_worker,
    manifest.side_panel?.default_path,
    ...Object.values(manifest.icons),
  ]) {
    if (!rel || !existsSync(path.join(extDir, rel))) {
      throw new Error(`Missing referenced extension asset: ${rel}`);
    }
  }

  console.log(
    'PASS Manifest V3 extension validated & icons generated (16px, 48px, 128px; zero <all_urls>, sidePanel compliant).',
  );
}

main();
