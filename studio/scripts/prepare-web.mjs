#!/usr/bin/env node
// prepare-web.mjs - sincroniza recursos/assets do repo para studio/www (bundled no Electron e Capacitor).
// Funciona em clone limpo: se a origem do repo nao existir (ex.: zip/dist ignorados), mantem o recurso
// ja versionado em studio/www/resources. O zip embutido precisa estar versionado (ver .gitignore raiz e docs/STUDIO.md).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STUDIO = path.resolve(HERE, '..');
const REPO = path.resolve(STUDIO, '..');
const WWW = path.join(STUDIO, 'www');
const RES = path.join(WWW, 'resources');
const ASSETS = path.join(WWW, 'assets');
const VENDOR = path.join(WWW, 'vendor');
for (const d of [RES, ASSETS, VENDOR]) fs.mkdirSync(d, { recursive: true });

function copyIf(src, dst, { required = false, label = '' } = {}) {
  if (!fs.existsSync(src)) {
    if (fs.existsSync(dst)) {
      console.warn(`[prepare-web] aviso: origem ausente (${label || path.relative(REPO, src)}); mantendo ${path.relative(STUDIO, dst)} (${fs.statSync(dst).size} bytes)`);
      return true;
    }
    if (required) throw new Error(`arquivo obrigatorio ausente: ${src} (e sem copia em ${dst})`);
    console.warn(`[prepare-web] aviso: origem ausente e sem copia: ${path.relative(REPO, src)}`);
    return false;
  }
  fs.copyFileSync(src, dst);
  const st = fs.statSync(dst);
  console.log(`[prepare-web] ${path.relative(REPO, src)} -> ${path.relative(STUDIO, dst)} (${st.size} bytes)`);
  return true;
}

// Recursos embutidos no app (offline). Em clone limpo valem as copias ja versionadas em www/resources/.
copyIf(path.join(REPO, 'apps/miragem-roku/dist/miragem-roku.zip'), path.join(RES, 'miragem-roku.zip'), { required: true, label: 'miragem-roku.zip' });
copyIf(path.join(REPO, 'kernels.json'), path.join(RES, 'kernels.json'), { required: true });
copyIf(path.join(REPO, 'brightscript_targets.json'), path.join(RES, 'brightscript_targets.json'));

// Assets visuais
copyIf(path.join(REPO, 'assets/logo.png'), path.join(ASSETS, 'logo.png'), { required: true });
copyIf(path.join(REPO, 'assets/parisienne.woff2'), path.join(ASSETS, 'parisienne.woff2'), { required: true });
copyIf(path.join(REPO, 'apps/miragem-roku/images/logo.png'), path.join(ASSETS, 'logo-roku.png'));

// Vendor (fflate ESM browser) para o importmap do WebView/Electron
const fflate = path.join(STUDIO, 'node_modules/fflate/esm/browser.js');
if (!copyIf(fflate, path.join(VENDOR, 'fflate.js'))) {
  if (!fs.existsSync(path.join(VENDOR, 'fflate.js'))) {
    throw new Error('fflate.js ausente em www/vendor e node_modules (rode npm ci)');
  }
}

console.log('[prepare-web] ok');
