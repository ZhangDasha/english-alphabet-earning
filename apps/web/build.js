const fs = require('node:fs');
const path = require('node:path');
const dist = path.join(__dirname, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
for (const file of ['index.html', 'src/app.js', 'src/styles.css']) {
  const target = file === 'index.html' ? 'index.html' : file.slice(4);
  fs.copyFileSync(path.join(__dirname, file), path.join(dist, target));
}
console.log('web build: static H5 ready');
