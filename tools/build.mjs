// Collects everything the website needs in dist/ (npm run build). Vercel runs this and puts dist/ online.
import fs from 'node:fs';
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
fs.rmSync('dist', { recursive: true, force: true });
for (const dir of ['src', 'data']) fs.cpSync(dir, 'dist/' + dir, { recursive: true });
// the libraries get their own folder: hosts often skip folders called node_modules
for (const lib of ['three/build', 'three/examples/jsm', 'earcut/src']) fs.cpSync('node_modules/' + lib, 'dist/lib/' + lib, { recursive: true });
const html = fs.readFileSync('index.html', 'utf8').replaceAll('./node_modules/', './lib/');
fs.writeFileSync('dist/index.html', html);

const { imports } = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
for (const file of Object.values(imports)) assert(fs.existsSync('dist/' + file), file + ' is missing in dist/');
console.log('dist/ is ready');
