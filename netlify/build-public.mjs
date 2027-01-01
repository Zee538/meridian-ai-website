import {copyFile, mkdir, readdir, rm, writeFile} from 'node:fs/promises';
import {dirname, extname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {screen} from './lib/deck-view.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist');
const publicDirectories = ['about', 'admin', 'assets', 'contact', 'css', 'demo', 'js', 'privacy', 'services', 'work'];
const publicExtensions = new Set(['.css', '.html', '.js', '.png', '.svg', '.txt', '.webp', '.woff2']);

async function copy(path) {
  const target = join(output, path);
  await mkdir(dirname(target), {recursive: true});
  await copyFile(join(root, path), target);
}

async function copyPublicDirectory(path) {
  for (const entry of await readdir(join(root, path), {withFileTypes: true})) {
    if (entry.name.startsWith('.')) continue;
    const relative = join(path, entry.name);
    if (entry.isDirectory()) await copyPublicDirectory(relative);
    else if (entry.isFile() && publicExtensions.has(extname(entry.name))) await copy(relative);
  }
}

await rm(output, {recursive: true, force: true});
for (const path of ['index.html', '404.html', '_headers', 'robots.txt', 'sitemap.xml']) await copy(path);
for (const directory of publicDirectories) await copyPublicDirectory(directory);
await mkdir(join(output, 'assets/vendor'), {recursive: true});
await copyFile(join(root, 'node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js'),
  join(output, 'assets/vendor/simplewebauthn-browser.js'));
await mkdir(join(output, 'deck'), {recursive: true});
await writeFile(join(output, 'deck', 'index.html'), await screen('signin').text());
console.log('Built the public deployment without server source or test files.');
