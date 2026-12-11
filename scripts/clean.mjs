import fs from 'node:fs';
import path from 'node:path';

const dirs = [
  'packages/shared-schema/dist',
  'packages/asset-manager/dist',
  'packages/converter/dist',
  'apps/chrome-extension/dist',
  'apps/figma-plugin/dist',
];

for (const dir of dirs) {
  const full = path.resolve(process.cwd(), dir);
  if (fs.existsSync(full)) {
    fs.rmSync(full, { recursive: true, force: true });
    console.log(`Removed ${dir}`);
  }
}
