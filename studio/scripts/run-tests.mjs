#!/usr/bin/env node
// run-tests.mjs - runner cross-platform dos testes unitarios/integracao do Studio.
// Coleta explicitamente tests/*.test.mjs (NUNCA o script manual de TV --test:tv, que precisa de TV/rede).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STUDIO = path.resolve(HERE, '..');
const TESTS_DIR = path.join(STUDIO, 'tests');
const files = fs.readdirSync(TESTS_DIR)
  .filter((f) => f.endsWith('.test.mjs'))
  .sort()
  .map((f) => path.join('tests', f));
if (!files.length) {
  console.error('Nenhum arquivo tests/*.test.mjs encontrado.');
  process.exit(1);
}
const args = ['--test', ...process.argv.slice(2), ...files];
const res = spawnSync(process.execPath, args, { cwd: STUDIO, stdio: 'inherit', env: process.env });
if (res.error) {
  console.error('Falha ao executar node --test:', res.error.message);
  process.exit(1);
}
process.exit(res.status === null ? 1 : res.status);
