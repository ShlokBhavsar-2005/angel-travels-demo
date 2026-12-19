// Copies only the website itself into dist/, so nothing private is ever uploaded.
// Wrangler runs this before each publish (see wrangler.jsonc).
import { cpSync, mkdirSync, rmSync } from 'node:fs';
const skip = ['angeltravellogo.png', 'urbania-poster.jpg'];
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
cpSync('index.html', 'dist/index.html');
cpSync('assets', 'dist/assets', { recursive: true, filter: (p) => !skip.some((s) => p.endsWith(s)) });
