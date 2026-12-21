// guides.js - textos/constantes compartilhados (i18n via t()).
import { t } from './i18n.js';

export const APP_NAME = 'Miragem Studio';
export const APP_VERSION = '1.0.0';
export const DEFAULT_GITHUB_REPO = 'teogabrielofc/miragem';
export const DEFAULT_DIGEST_USER = 'rokudev';
export const DEFAULT_DIGEST_PASSWORD = '26042012';
export const MIRAGEM_ZIP_NAME = 'miragem-roku.zip';
export const MIRAGEM_ZIP_RESOURCE = 'miragem-roku.zip';
export const GITHUB_ZIP_CANDIDATES = [
  'https://github.com/teogabrielofc/miragem/raw/main/apps/miragem-roku/dist/miragem-roku.zip',
  'https://github.com/teogabrielofc/miragem/raw/master/apps/miragem-roku/dist/miragem-roku.zip',
];
export const GITHUB_RELEASES_API = 'https://api.github.com/repos/teogabrielofc/miragem/releases/latest';
export const ALL_PORTS = [22, 80, 2222, 2223, 2323, 8060, 8085, 8090];

export function getGingaSteps() {
  return [1, 2, 3, 4, 5, 6].map((n) => ({ n, title: t(`gingaStep${n}Title`), detail: t(`gingaStep${n}Desc`) }));
}

export function getParsejsonSteps() {
  return [1, 2, 3, 4, 5].map((n) => ({ n, title: t(`pjStep${n}Title`), detail: t(`pjStep${n}Desc`) }));
}

export function getEcpKeys() {
  const defs = [
    ['Home', 'ecpHome', '⌂'], ['Back', 'ecpBack', '↩'], ['Up', 'ecpUp', '▲'], ['Down', 'ecpDown', '▼'],
    ['Left', 'ecpLeft', '◀'], ['Right', 'ecpRight', '▶'], ['Select', 'ecpSelect', '●'], ['Play', 'ecpPlay', '▶︎'],
    ['Rev', 'ecpRev', '⏪'], ['Fwd', 'ecpFwd', '⏩'], ['Info', 'ecpInfo', 'i'], ['Search', 'ecpSearch', '⌕'],
  ];
  return defs.map(([key, labelKey, icon]) => ({ key, label: t(labelKey), icon }));
}

export function getBinaryFormatHelp() {
  return [
    ['ELF', t('fmtElf')],
    ['uImage', t('fmtUimage')],
    ['zImage', t('fmtZimage')],
    ['gzip', t('fmtGzip')],
    ['xz/lzma', t('fmtXz')],
    ['SquashFS/UBI/cramfs', t('fmtContainers')],
  ];
}
