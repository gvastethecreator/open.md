import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const requiredFiles = [
  'index.html',
  'src/main.js',
  'src/app-loading-screen.js',
  'src/styles.css',
  'src/themes.json',
  'src/themes.runtime.json',
  'scripts/generate-runtime-themes.mjs',
  'src/assets/icon.png',
  'src/assets/app-icon.png',
  'src/assets/fonts/InterVariable.woff2',
  'src/assets/fonts/InterVariable-Italic.woff2',
  'src/assets/fonts/LICENSE.txt',
  'src/assets/fonts/PxPlus_IBM_VGA8.ttf',
  'src/assets/fonts/LICENSE-IBM-VGA.txt',
  'src-tauri/tauri.conf.json',
  'src-tauri/capabilities/default.json',
  'docs/FILE_ASSOCIATIONS.md'
];

for (const relativePath of requiredFiles) {
  const absolutePath = path.join(root, relativePath);
  if (!existsSync(absolutePath)) {
    throw new Error(`Missing required file: ${relativePath}`);
  }
}

const indexHtml = readFileSync(path.join(root, 'index.html'), 'utf8');
const stylesCss = readFileSync(path.join(root, 'src/styles.css'), 'utf8');
const appLoadingSource = readFileSync(path.join(root, 'src/app-loading-screen.js'), 'utf8');

function readPngInfo(relativePath) {
  const bytes = readFileSync(path.join(root, relativePath));
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!bytes.subarray(0, signature.length).equals(signature) || bytes.length < 26) {
    throw new Error(`${relativePath} must be a valid PNG`);
  }

  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    colorType: bytes[25],
    byteLength: bytes.length,
  };
}

const expectedPngOutputs = [
  ['src/assets/app-icon.png', 256, 256],
  ['src-tauri/icons/32x32.png', 32, 32],
  ['src-tauri/icons/128x128.png', 128, 128],
  ['src-tauri/icons/128x128@2x.png', 256, 256],
];
for (const [relativePath, expectedWidth, expectedHeight] of expectedPngOutputs) {
  const info = readPngInfo(relativePath);
  if (info.width !== expectedWidth || info.height !== expectedHeight) {
    throw new Error(`${relativePath} must be ${expectedWidth}x${expectedHeight}, got ${info.width}x${info.height}`);
  }
  if (info.colorType !== 6) {
    throw new Error(`${relativePath} must preserve an RGBA channel for transparent edges`);
  }
}
const appIconInfo = readPngInfo('src/assets/app-icon.png');
if (appIconInfo.byteLength >= 128 * 1024) {
  throw new Error('src/assets/app-icon.png must stay optimized for web use (under 128 KiB)');
}

if (!indexHtml.includes('src="/src/main.js"')) {
  throw new Error('index.html must load /src/main.js');
}
if (!indexHtml.includes('href="/src/styles.css"')) {
  throw new Error('index.html must load /src/styles.css');
}
if (!indexHtml.includes('href="/src/assets/app-icon.png"')) {
  throw new Error('index.html must load /src/assets/app-icon.png as favicon');
}
const legacyAssetName = ['openmd', 'icon.png'].join('-');
if (indexHtml.includes(legacyAssetName)) {
  throw new Error('stale legacy icon asset references must be removed');
}
const legacyProductName = ['Open', 'MD'].join('');
if (indexHtml.includes(legacyProductName)) {
  throw new Error('visible product branding must use open.md');
}

const requiredAccessibleControls = [
  'id="empty-open-button"',
  'id="toolbar-open-button"',
  'id="help-toggle-button"',
  'id="close-help-button"',
  'id="about-help-title"',
  'id="quick-start-title"',
  'id="shortcuts-help-title"',
  'id="reading-tools-button"',
  'id="reading-tools-panel"',
  'id="basic-options-panel"',
  'id="advanced-options-panel"',
  'id="sans-font-button"',
  'id="mono-font-button"',
  'id="always-on-top-button"',
  'id="editor-view"',
  'id="editor-canvas"',
  'id="source-mode-button"',
  'id="edit-mode-button"',
  'id="editor-save-button"',
  'id="line-gutter"',
  'id="document-minimap"',
  'id="minimap-document"',
  'id="minimap-viewport"',
  'id="source-view"',
  'data-reading-tool="lineGuide"',
  'data-reading-tool="minimap"',
  'data-reading-tool="wordWrap"',
  'data-reading-tool="stats"',
  'data-reading-tool="coloredHeadings"',
  'data-preference-toggle="autoSave"',
  'id="theme-select"',
  '<selectedcontent></selectedcontent>',
  'class="titlebar-save-state"',
  'id="status-context"',
  'id="window-minimize-button"',
  'id="window-maximize-button"',
  'id="window-close-button"',
  'data-tauri-drag-region',
  'role="status" aria-live="polite"',
];
for (const marker of requiredAccessibleControls) {
  if (!indexHtml.includes(marker)) {
    throw new Error(`index.html is missing required accessible UI marker: ${marker}`);
  }
}

const brailleLoadingFrames = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
for (const marker of [
  'id="app-loading-screen"',
  'body class="is-word-wrap is-app-loading"',
  `data-loading-frames="${brailleLoadingFrames}"`,
  'data-loading-fps="14"',
  '__openMdLoadingBootstrap',
]) {
  if (!indexHtml.includes(marker)) {
    throw new Error(`index.html is missing the first-paint loading contract marker: ${marker}`);
  }
}
if (indexHtml.includes('data-loading-label') || stylesCss.includes('.app-loading-label')) {
  throw new Error('The first-paint loader must remain glyph-only with no visible loading label');
}
for (const marker of [
  '.app-loading-screen',
  '.app-loading-screen.is-exiting',
  'body.is-app-loading',
  'is-app-revealing',
]) {
  if (!stylesCss.includes(marker)) {
    throw new Error(`src/styles.css is missing the loading screen style marker: ${marker}`);
  }
}
if (!appLoadingSource.includes("const DEFAULT_FRAMES = Object.freeze(['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'])")) {
  throw new Error('src/app-loading-screen.js must preserve the Braille Orbital Swarm frame sequence');
}

if (/\sstyle\s*=/.test(indexHtml)) {
  throw new Error('index.html must not use inline style attributes');
}

if (!stylesCss.includes('box-sizing: border-box') || !stylesCss.includes('prefers-reduced-motion')) {
  throw new Error('src/styles.css must preserve global box sizing and reduced-motion support');
}
if (!stylesCss.includes('--toolbar-height: 30px') || !stylesCss.includes('--motion-ease-out: cubic-bezier')) {
  throw new Error('src/styles.css must preserve the minimal status bar and semantic easing tokens');
}
if (
  !stylesCss.includes('.status-metric--zoom')
  || !stylesCss.includes('.iconoir-search::before')
  || stylesCss.includes('transition: font-size')
) {
  throw new Error('src/styles.css must preserve zoom status without animating document font size');
}
if (
  !stylesCss.includes('.toast-surface')
  || !stylesCss.includes('.toast.is-animating .toast-message')
  || !stylesCss.includes('will-change: clip-path, opacity, transform')
  || /\.toast-message\s*\{[^}]*transition:/s.test(stylesCss)
) {
  throw new Error('src/styles.css must keep toast motion on isolated WAAPI layers');
}
if (!stylesCss.includes('.help-project-facts') || !stylesCss.includes('.help-steps')) {
  throw new Error('src/styles.css must preserve the About and Help composition');
}
if (!stylesCss.includes('--titlebar-height: 32px') || !stylesCss.includes('filter: blur(1px)')) {
  throw new Error('src/styles.css must preserve the compact custom title bar and minimap blur');
}
if (!stylesCss.includes('.reading-tools-panel') || !stylesCss.includes('.document-minimap')) {
  throw new Error('src/styles.css must include the concealed reading tools and minimap surfaces');
}
if (!stylesCss.includes('.minimap-document') || !stylesCss.includes('.minimap-viewport')) {
  throw new Error('src/styles.css must render a live document mirror with a real viewport overlay');
}
if (!stylesCss.includes('body.is-minimap .markdown-body')) {
  throw new Error('src/styles.css must reserve reading space for the opt-in minimap on narrow layouts');
}
if (!stylesCss.includes('.source-markup-token') || !stylesCss.includes('font-weight: 750')) {
  throw new Error('src/styles.css must distinguish Markdown markup in source mode');
}
if (
  !stylesCss.includes('--content-depth-filter: drop-shadow(1px 1px 2px rgba(0, 0, 0, 0.1))')
  || !stylesCss.includes('body.is-word-wrap .source-view')
  || !stylesCss.includes('body:not(.is-word-wrap) :is(.markdown-body, .source-view, .editor-view)')
) {
  throw new Error('src/styles.css must preserve configurable wrapping and subtle content depth');
}

if (
  !stylesCss.includes('.reading-tools-panel')
  || !stylesCss.includes('--content-edge-fade')
  || !stylesCss.includes('mask-image: linear-gradient(')
  || !stylesCss.includes('.reader-page')
) {
  throw new Error('src/styles.css must preserve typography controls and content edge fade masks');
}
if (
  !stylesCss.includes('@font-face')
  || !stylesCss.includes('InterVariable.woff2')
  || !stylesCss.includes('InterVariable-Italic.woff2')
) {
  throw new Error('src/styles.css must bundle Inter normal and italic as the default sans family');
}
if (!stylesCss.includes('.classic-line-content') || !stylesCss.includes('.classic-line-preview')) {
  throw new Error('src/styles.css must include Classic editor content and preview surfaces');
}
const themesRaw = readFileSync(path.join(root, 'src/themes.json'), 'utf8').trim();
if (!themesRaw) {
  throw new Error('src/themes.json cannot be empty');
}

let themes;
try {
  themes = JSON.parse(themesRaw);
} catch (error) {
  throw new Error(`src/themes.json is not valid JSON: ${error.message}`);
}

if (!Array.isArray(themes) || themes.length === 0) {
  throw new Error('src/themes.json must contain a non-empty array of themes');
}

const requiredThemeKeys = ['name', 'background', 'foreground'];
const seenThemeNames = new Set();
for (const [index, theme] of themes.entries()) {
  if (!theme || typeof theme !== 'object' || Array.isArray(theme)) {
    throw new Error(`Theme at index ${index} must be an object`);
  }

  for (const key of requiredThemeKeys) {
    if (typeof theme[key] !== 'string' || theme[key].trim() === '') {
      throw new Error(`Theme at index ${index} is missing a valid string property: ${key}`);
    }
  }

  const normalizedName = theme.name.trim().toLowerCase();
  if (seenThemeNames.has(normalizedName)) {
    throw new Error(`Duplicate theme name detected: ${theme.name}`);
  }

  seenThemeNames.add(normalizedName);
}

const runtimeThemesRaw = readFileSync(path.join(root, 'src/themes.runtime.json'), 'utf8').trim();
let runtimeThemes;
try {
  runtimeThemes = JSON.parse(runtimeThemesRaw);
} catch (error) {
  throw new Error(`src/themes.runtime.json is not valid JSON: ${error.message}`);
}

const runtimeThemeKeys = [
  'name',
  'background',
  'foreground',
  'color_02',
  'color_03',
  'color_05',
  'color_06',
  'color_07',
  'color_08',
];
if (!Array.isArray(runtimeThemes) || runtimeThemes.length !== themes.length) {
  throw new Error(`Runtime themes must preserve all ${themes.length} source themes`);
}
for (const [index, theme] of runtimeThemes.entries()) {
  if (Object.keys(theme).join('|') !== runtimeThemeKeys.join('|')) {
    throw new Error(`Runtime theme at index ${index} has an unexpected field set`);
  }
  for (const key of runtimeThemeKeys) {
    if (theme[key] !== themes[index][key]) {
      throw new Error(`Runtime theme drift at index ${index}, field ${key}`);
    }
  }
}

const tauriConfig = JSON.parse(readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
if (tauriConfig?.productName !== 'open.md' || tauriConfig?.app?.windows?.[0]?.title !== 'open.md') {
  throw new Error('src-tauri/tauri.conf.json must expose open.md as the visible product name');
}
if (tauriConfig?.build?.frontendDist !== '../dist') {
  throw new Error('src-tauri/tauri.conf.json must keep build.frontendDist set to ../dist for Vite build');
}
if (tauriConfig?.app?.windows?.[0]?.decorations !== false) {
  throw new Error('src-tauri/tauri.conf.json must keep the main window undecorated');
}
if (tauriConfig?.app?.withGlobalTauri !== false) {
  throw new Error('src-tauri/tauri.conf.json must keep withGlobalTauri disabled');
}
if (!tauriConfig?.app?.security?.csp?.includes('img-src') || !tauriConfig.app.security.csp.includes('blob:')) {
  throw new Error('src-tauri/tauri.conf.json must preserve the local image CSP mask');
}
const markdownAssociation = tauriConfig?.bundle?.fileAssociations?.find((association) =>
  association.ext?.includes('md') && association.ext?.includes('markdown')
);
if (markdownAssociation?.role !== 'Viewer' || markdownAssociation?.mimeType !== 'text/markdown') {
  throw new Error('src-tauri/tauri.conf.json must register Markdown files as a viewer association');
}

const capabilities = JSON.parse(readFileSync(path.join(root, 'src-tauri/capabilities/default.json'), 'utf8'));
for (const permission of [
  'core:window:allow-toggle-maximize',
  'core:window:allow-minimize',
  'core:window:allow-close',
  'core:window:allow-destroy',
  'core:window:allow-set-always-on-top',
]) {
  if (!capabilities.permissions?.includes(permission)) {
    throw new Error(`src-tauri/capabilities/default.json is missing ${permission}`);
  }
}

const usedIconClasses = new Set();
const scanIconClasses = (source) => {
  for (const match of source.matchAll(/["'`]([^"'`]*)["'`]/g)) {
    for (const token of match[1].split(/\s+/)) {
      if (/^(?:iconoir|ti)-[a-z0-9-]+$/.test(token) && !token.endsWith('-')) {
        usedIconClasses.add(token);
      }
    }
  }
};
scanIconClasses(indexHtml);
for (const entry of readdirSync(path.join(root, 'src'))) {
  if (entry.endsWith('.js') && !entry.endsWith('.test.js')) {
    scanIconClasses(readFileSync(path.join(root, 'src', entry), 'utf8'));
  }
}
for (const iconClass of usedIconClasses) {
  const escaped = iconClass.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rule = stylesCss.match(new RegExp(`\\.${escaped}::before\\s*\\{[^}]*--icon-mask:\\s*url\\("([^"]+)"\\)`));
  if (!rule) {
    throw new Error(`src/styles.css is missing an --icon-mask rule for ${iconClass}`);
  }
  const svgPath = path.resolve(root, 'src', rule[1]);
  if (!existsSync(svgPath)) {
    throw new Error(`src/styles.css references missing SVG for ${iconClass}: ${rule[1]}`);
  }
}

console.log(`Static frontend validation passed (${themes.length} themes found).`);
