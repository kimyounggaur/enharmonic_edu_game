import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'dist');
fs.mkdirSync(output, { recursive: true });
for (const name of ['index.html', 'remaster.css', 'world3d.css', 'world3d.js', 'assets']) {
  fs.cpSync(path.join(root, name), path.join(output, name), { recursive: true });
}
console.log('Static game built in dist/');
