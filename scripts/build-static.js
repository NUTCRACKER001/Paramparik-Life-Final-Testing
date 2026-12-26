'use strict';
/* Storefront Vercel build: copy only public storefront assets into dist/. */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for (const file of ['index.html', '404.html']) {
  if (fs.existsSync(path.join(root, file))) {
    fs.copyFileSync(path.join(root, file), path.join(out, file));
  }
}
for (const dir of ['css', 'js', 'assets']) {
  if (fs.existsSync(path.join(root, dir))) {
    fs.cpSync(path.join(root, dir), path.join(out, dir), { recursive: true });
  }
}
if (fs.existsSync(path.join(root, 'data', 'catalogue.js'))) {
  fs.mkdirSync(path.join(out, 'data'), { recursive: true });
  fs.copyFileSync(path.join(root, 'data', 'catalogue.js'), path.join(out, 'data', 'catalogue.js'));
}

console.log('Storefront static files built in dist/');
