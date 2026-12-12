// Copies the web app into www/ for the iPhone build (Capacitor bundles www/ into the app).
// The website itself is still served straight from the repository root by GitHub Pages.
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const FILES = ['index.html', 'styles.css', 'app.js', 'products.js', 'learn.js', 'config.js', 'legal.js',
  'privacy.html', 'terms.html', 'support.html', 'manifest.webmanifest'];
const DIRS = ['fonts', 'icons'];

rmSync('www', { recursive: true, force: true });
mkdirSync('www');
for (const f of FILES) cpSync(f, `www/${f}`);
for (const d of DIRS) cpSync(d, `www/${d}`, { recursive: true });

// The App Store build must never include the testing switches.
const cfg = readFileSync('www/config.js', 'utf8');
writeFileSync('www/config.js', cfg.replace(/DEV_TOOLS:\s*true/, 'DEV_TOOLS: false'));
console.log('www/ ready (DEV_TOOLS forced off for the app build)');
