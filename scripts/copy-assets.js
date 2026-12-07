import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const govukDistDir = path.join(rootDir, 'node_modules', 'govuk-frontend', 'dist', 'govuk');
const publicAssetsDir = path.join(rootDir, 'public', 'assets');

fs.mkdirSync(publicAssetsDir, { recursive: true });

// Remove branded assets left by earlier builds.
for (const entry of ['fonts', 'images', 'manifest.json', 'rebrand']) {
  fs.rmSync(path.join(publicAssetsDir, entry), { recursive: true, force: true });
}

// Copy GOV.UK Frontend JavaScript bundle and sourcemap
for (const filename of ['govuk-frontend.min.js', 'govuk-frontend.min.js.map']) {
  fs.copyFileSync(
    path.join(govukDistDir, filename),
    path.join(publicAssetsDir, filename)
  );
}

console.log('Copied GOV.UK Frontend JavaScript to public/assets');
