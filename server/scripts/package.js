// Builds the submission ZIP: npm run package
// Runs the pre-submission check first (stops if anything FAILS), then zips the project into the
// folder ABOVE the project, leaving out node_modules, build output, logs, secrets and temporary
// database files. It then re-opens the ZIP and verifies every file's checksum.
//   npm run package -- --skip-check     zip without running the check
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');
const NAME = path.basename(ROOT);
const OUT = path.join(path.dirname(ROOT), `${NAME}-submission.zip`);

if (!process.argv.includes('--skip-check')) {
  const c = spawnSync(process.execPath, [path.join(here, 'check.js'), '--strict'], { stdio: 'inherit' });
  if (c.status !== 0) { console.error('The ZIP was not built because the check found problems (✗). Fix them and run npm run package again.'); process.exit(1); }
}

const EXCLUDE_DIRS = new Set(['node_modules', 'dist', '.git', '.vite', '.cache', '.idea', '.vscode', 'coverage', '.scratch']);
const EXCLUDE_FILE = [/\.db-(journal|wal|shm)$/i, /\.log$/i, /^\.env(\..*)?$/i, /^\.DS_Store$/, /^Thumbs\.db$/i, /^desktop\.ini$/i, /^test-.*\.db$/i, /\.zip$/i, /~$/];
const files = [];
(function walk(dir, rel) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!EXCLUDE_DIRS.has(e.name)) walk(path.join(dir, e.name), r); } else if (e.isFile() && !EXCLUDE_FILE.some((x) => x.test(e.name))) files.push(r);
  }
})(ROOT, '');
for (const must of ['README.md', 'package.json', 'package-lock.json', 'server/data/supermarket.db', 'server/src/index.js', 'client/src/App.jsx']) {
  if (!files.includes(must)) { console.error(`Missing ${must}; not packaging.`); process.exit(1); }
}

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf) => { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const now = new Date();
const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

const chunks = [];
const central = [];
let offset = 0;
for (const rel of files) {
  const data = fs.readFileSync(path.join(ROOT, rel));
  const name = Buffer.from(`${NAME}/${rel}`, 'utf8');
  const comp = zlib.deflateRawSync(data, { level: 9 });
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
  local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
  chunks.push(local, name, comp);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8); cd.writeUInt16LE(8, 10);
  cd.writeUInt16LE(dosTime, 12); cd.writeUInt16LE(dosDate, 14); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(comp.length, 20);
  cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(offset, 42);
  central.push(cd, name);
  offset += local.length + name.length + comp.length;
}
const cdBuf = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
fs.writeFileSync(OUT, Buffer.concat([...chunks, cdBuf, end]));

// Re-open and verify every entry.
const zip = fs.readFileSync(OUT);
let p = zip.readUInt32LE(zip.length - 22 + 16);
const count = zip.readUInt16LE(zip.length - 22 + 10);
for (let i = 0; i < count; i++) {
  const nameLen = zip.readUInt16LE(p + 28);
  const local = zip.readUInt32LE(p + 42);
  const nm = zip.toString('utf8', p + 46, p + 46 + nameLen);
  const crc = zip.readUInt32LE(p + 16);
  const lnl = zip.readUInt16LE(local + 26);
  const csize = zip.readUInt32LE(local + 18);
  const body = zlib.inflateRawSync(zip.subarray(local + 30 + lnl, local + 30 + lnl + csize));
  if (crc32(body) !== crc) { console.error(`Verification failed for ${nm}; do not submit this ZIP.`); process.exit(1); }
  p += 46 + nameLen;
}
const mb = (zip.length / 1048576).toFixed(1);
console.log(`\nBuilt and verified ${OUT}`);
console.log(`  ${count} files, ${mb} MB, includes server/data/supermarket.db; node_modules, build output and temporary files left out.`);
console.log('  Last step: unzip it into a new folder, run npm install and npm run dev, and check your Run ID appears.');
