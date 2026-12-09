import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const INDEX_PATH = path.join(ROOT, 'index.html');
const MANIFEST_PATH = path.join(ROOT, '.cache-versions.json');

const forceAll = process.argv.includes('--all');
let html = fs.readFileSync(INDEX_PATH, 'utf8');

let prevHashes = {};
if (fs.existsSync(MANIFEST_PATH)) {
  try {
    prevHashes = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) || {};
  } catch (e) {
    prevHashes = {};
  }
}

const nextHashes = { ...prevHashes };
const bumped = [];
const assetRe = /((?:href|src)=")((?:css|js)\/[^"?]+)\?v=(\d+)(")/g;

html = html.replace(assetRe, (full, prefix, relPath, verStr, suffix) => {
  const fullAssetPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullAssetPath)) return full;
  const content = fs.readFileSync(fullAssetPath);
  const hash = crypto.createHash('sha256').update(content).digest('hex').slice(0, 12);
  nextHashes[relPath] = hash;

  const changed = forceAll || (prevHashes[relPath] && prevHashes[relPath] !== hash);
  if (changed) {
    const nextVer = Number(verStr) + 1;
    bumped.push(`${relPath}: v=${verStr} -> v=${nextVer}`);
    return `${prefix}${relPath}?v=${nextVer}${suffix}`;
  }
  return full;
});

fs.writeFileSync(MANIFEST_PATH, JSON.stringify(nextHashes, null, 2) + '\n', 'utf8');
if (bumped.length) {
  fs.writeFileSync(INDEX_PATH, html, 'utf8');
  console.log('Bumped cache versions:\n' + bumped.join('\n'));
} else {
  console.log('Cache manifest synced (no asset version bumps needed).');
}
