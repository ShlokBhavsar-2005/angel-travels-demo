// Copies only the website itself into dist/, so nothing private is ever uploaded.
// Wrangler runs this before each publish (see wrangler.jsonc).
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
const skip = ['angeltravellogo.png', 'urbania-poster.jpg', '.pdf', '.jpeg']; // .pdf and .jpeg: private bills and register photos
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
readdirSync('.').filter((f) => f.endsWith('.html')).forEach((f) => cpSync(f, `dist/${f}`));
cpSync('assets', 'dist/assets', { recursive: true, filter: (p) => !skip.some((s) => p.endsWith(s)) });
