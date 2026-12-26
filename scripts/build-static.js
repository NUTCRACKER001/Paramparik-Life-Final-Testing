'use strict';
/* Unified Vercel build: copy storefront static assets into dist/ and admin portal pages into dist/admin/.
   Nothing from server/, backend/, test/, tests/ or project root secrets is served as a static file. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// 1. Storefront static files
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

// 2. Admin portal static files
fs.cpSync(path.join(root, 'admin'), path.join(out, 'admin'), { recursive: true });
if (fs.existsSync(path.join(root, 'public', 'assets', 'brand'))) {
  fs.cpSync(path.join(root, 'public', 'assets', 'brand'), path.join(out, 'assets', 'brand'), { recursive: true });
}

// Fingerprint admin scripts and styles for long-lived caching
const page = path.join(out, 'admin', 'index.html');
fs.writeFileSync(
  page,
  fs.readFileSync(page, 'utf8').replace(/(src|href)="([\w.-]+\.(?:js|css))\?v=dev"/g, (all, attr, file) => {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(out, 'admin', file))).digest('hex').slice(0, 10);
    return `${attr}="${file}?v=${hash}"`;
  })
);
if (fs.readFileSync(page, 'utf8').includes('?v=dev"')) {
  throw new Error('A script or style in admin/index.html was not found.');
}

console.log('Unified storefront and admin portal static files built in dist/');
