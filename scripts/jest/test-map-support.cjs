'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '../..');
const COLLECTOR_VERSION = '1';
const VLQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const VLQ_LOOKUP = new Int8Array(128).fill(-1);
for (let i = 0; i < VLQ_CHARS.length; i += 1) {
  VLQ_LOOKUP[VLQ_CHARS.charCodeAt(i)] = i;
}

/**
 * Returns the configured output directory when per-test map collection is enabled.
 * Ordinary PR and local runs leave this unset so transformation and test execution
 * incur zero tracking overhead.
 */
function getTestMapDir() {
  const value = process.env.OROT_MOBILE_TEST_MAP_DIR;
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  const trimmed = value.trim();
  return path.isAbsolute(trimmed) ? trimmed : path.resolve(REPO_ROOT, trimmed);
}

function isCollectionEnabled() {
  return getTestMapDir() !== null;
}

/** Normalize an absolute or repo-relative path to POSIX repo-relative form. */
function toRepoRelativePath(filePath, repoRoot = REPO_ROOT) {
  const abs = path.isAbsolute(filePath) ? filePath : path.resolve(repoRoot, filePath);
  const rel = path.relative(repoRoot, abs).split(path.sep).join('/');
  return rel;
}

/** Project source paths tracked in the per-test executed-line map. */
function isTrackedSourcePath(relPath) {
  if (!relPath || relPath.startsWith('..') || relPath.includes('/node_modules/')) {
    return false;
  }
  if (relPath.startsWith('apps/mobile/src/') || relPath.startsWith('apps/mobile/test-support/')) {
    return !/\.(test|spec)\.[jt]sx?$/.test(relPath);
  }
  if (/^packages\/[^/]+\/src\//.test(relPath)) {
    return !/\.(test|spec)\.[jt]sx?$/.test(relPath);
  }
  return false;
}

/** Compute byte offsets where each 1-based line begins in UTF-8 text. */
function computeLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

/**
 * Decode Babel's VLQ source-map mappings into a compact 1-based lookup array
 * mapping each generated JS line to its primary original TS/TSX source line.
 */
function buildCompiledToOriginalLineMap(sourceMap, compiledCode) {
  const lineStarts = computeLineStarts(compiledCode);
  const compiledLineCount = lineStarts.length;
  const origLines = new Array(compiledLineCount).fill(0);
  const mappings = sourceMap && typeof sourceMap.mappings === 'string' ? sourceMap.mappings : '';
  if (!mappings) {
    for (let i = 0; i < compiledLineCount; i += 1) origLines[i] = i + 1;
    return { lineStarts, origLines };
  }

  let genLine = 0;
  let origLine = 0;
  let pos = 0;
  const len = mappings.length;

  const readVlq = () => {
    let result = 0;
    let shift = 0;
    while (pos < len) {
      const code = mappings.charCodeAt(pos++);
      const digit = code < 128 ? VLQ_LOOKUP[code] : -1;
      if (digit < 0) return 0;
      const continuation = digit & 32;
      result += (digit & 31) << shift;
      shift += 5;
      if (!continuation) break;
    }
    const isNegative = (result & 1) === 1;
    const value = result >> 1;
    return isNegative ? -value : value;
  };

  while (pos < len && genLine < compiledLineCount) {
    const ch = mappings.charCodeAt(pos);
    if (ch === 59) {
      // ';' advances to the next generated line.
      genLine += 1;
      pos += 1;
      continue;
    }
    if (ch === 44) {
      // ',' separates segments on the same line.
      pos += 1;
      continue;
    }
    // Segment fields: [genCol, sourceIdx?, origLineDelta?, origColDelta?, nameIdx?].
    readVlq(); // genCol
    if (pos < len && mappings.charCodeAt(pos) !== 44 && mappings.charCodeAt(pos) !== 59) {
      readVlq(); // sourceIdx
      origLine += readVlq();
      readVlq(); // origCol
      if (pos < len && mappings.charCodeAt(pos) !== 44 && mappings.charCodeAt(pos) !== 59) {
        readVlq(); // nameIdx
      }
      if (origLines[genLine] === 0) {
        origLines[genLine] = Math.max(1, origLine + 1);
      }
    }
  }

  // Fill unmapped generated lines by carrying forward the nearest mapped line.
  let lastLine = 1;
  for (let i = 0; i < compiledLineCount; i += 1) {
    if (origLines[i] > 0) lastLine = origLines[i];
    else origLines[i] = lastLine;
  }
  return { lineStarts, origLines };
}

function lineMapFilePath(mapDir, relPath) {
  const digest = crypto.createHash('sha1').update(relPath).digest('hex');
  return path.join(mapDir, 'linemaps', `${digest}.json`);
}

/** Persist the compiled->original line table once per transformed source file. */
function writeLineMapForFile(mapDir, filename, compiledCode, sourceMap) {
  const relPath = toRepoRelativePath(filename);
  if (!isTrackedSourcePath(relPath)) return;
  const target = lineMapFilePath(mapDir, relPath);
  if (fs.existsSync(target)) return;
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  const table = buildCompiledToOriginalLineMap(sourceMap, compiledCode);
  // Write atomically via temp suffix so parallel Jest workers never observe partial JSON.
  const tmp = `${target}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(table), 'utf8');
    fs.renameSync(tmp, target);
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // Ignore cleanup race when another worker wrote the same file first.
    }
  }
}

/**
 * Footer appended only to apps/mobile/src/i18n/ko.ts during collection runs.
 * Wraps the exported catalog in a lightweight Proxy so key lookups and dynamic
 * enumerations (Object.keys, spread, for..in) are recorded without modifying app source.
 */
function buildI18nProxyFooter() {
  return [
    '\n;if (exports && exports.ko && typeof exports.ko === "object") {',
    '  const __orotRawKo = exports.ko;',
    '  exports.ko = new Proxy(__orotRawKo, {',
    '    get(target, prop, receiver) {',
    '      if (typeof prop === "string" && Object.prototype.hasOwnProperty.call(target, prop)) {',
    '        const track = globalThis.__OROT_TRACK_I18N_KEY__;',
    '        if (typeof track === "function") track(prop);',
    '      }',
    '      return Reflect.get(target, prop, receiver);',
    '    },',
    '    ownKeys(target) {',
    '      const markDynamic = globalThis.__OROT_TRACK_I18N_DYNAMIC__;',
    '      if (typeof markDynamic === "function") markDynamic();',
    '      return Reflect.ownKeys(target);',
    '    },',
    '  });',
    '}\n',
  ].join('\n');
}

function isKoCatalogFile(filename) {
  return toRepoRelativePath(filename) === 'apps/mobile/src/i18n/ko.ts';
}

function computeSupportVersion() {
  return crypto
    .createHash('sha256')
    .update(fs.readFileSync(__filename, 'utf8'))
    .digest('hex')
    .slice(0, 16);
}

/**
 * Compute the transformer version hash from pure file contents so CI pilot jobs
 * without installed node_modules produce the exact same fingerprint as Jest runs.
 */
function computeTransformerVersion(repoRoot = REPO_ROOT) {
  const transformerPath = path.join(repoRoot, 'scripts/jest/fast-transformer.cjs');
  const babelOwnerPath = path.join(repoRoot, 'scripts/jest/jest-babel-owner.cjs');
  const babelManifestPath = path.join(repoRoot, 'scripts/jest/package.json');
  return crypto
    .createHash('sha256')
    .update(fs.readFileSync(transformerPath, 'utf8'))
    .update('\0')
    .update(fs.readFileSync(babelOwnerPath, 'utf8'))
    .update('\0')
    .update(fs.readFileSync(babelManifestPath, 'utf8'))
    .update('\0')
    .update(computeSupportVersion())
    .digest('hex')
    .slice(0, 16);
}

module.exports = {
  COLLECTOR_VERSION,
  REPO_ROOT,
  buildCompiledToOriginalLineMap,
  buildI18nProxyFooter,
  computeLineStarts,
  computeSupportVersion,
  computeTransformerVersion,
  getTestMapDir,
  isCollectionEnabled,
  isKoCatalogFile,
  isTrackedSourcePath,
  lineMapFilePath,
  toRepoRelativePath,
  writeLineMapForFile,
};
