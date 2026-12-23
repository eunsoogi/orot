'use strict';

const fs = require('node:fs');
const inspector = require('node:inspector');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const {
  computeLineStarts,
  getTestMapDir,
  isTrackedSourcePath,
  lineMapFilePath,
  toRepoRelativePath,
} = require('./test-map-support.cjs');

// Resolve jest-environment-node from @orot/mobile's jest installation under pnpm's strict layout.
const mobileRoot = path.resolve(__dirname, '../../apps/mobile');
const jestDir = path.dirname(require.resolve('jest/package.json', { paths: [mobileRoot] }));
const jestCoreDir = path.dirname(require.resolve('@jest/core/package.json', { paths: [jestDir] }));
const jestEnvNodeModule = require(
  require.resolve('jest-environment-node', { paths: [mobileRoot, jestDir, jestCoreDir] }),
);
const NodeEnvironment =
  jestEnvNodeModule.TestEnvironment ?? jestEnvNodeModule.default ?? jestEnvNodeModule;

let profilerSession = null;
const lineMapCache = new Map();

function ensureProfilerSession() {
  if (profilerSession) return profilerSession;
  const session = new inspector.Session();
  session.connect();
  session.post('Profiler.enable');
  // callCount: false records executed blocks with minimal V8 JIT/bytecode overhead.
  session.post('Profiler.startPreciseCoverage', { callCount: false, detailed: true });
  profilerSession = session;
  return session;
}

function takePreciseCoverageSync(session) {
  let scripts = [];
  session.post('Profiler.takePreciseCoverage', (err, res) => {
    if (!err && res && Array.isArray(res.result)) {
      scripts = res.result;
    }
  });
  return scripts;
}

function normalizeScriptUrl(url) {
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('file://')) {
    try {
      return fileURLToPath(url);
    } catch {
      return null;
    }
  }
  return path.isAbsolute(url) ? url : null;
}

function loadLineMap(mapDir, relPath, absPath) {
  if (lineMapCache.has(relPath)) return lineMapCache.get(relPath);
  const cachedFile = lineMapFilePath(mapDir, relPath);
  let table = null;
  if (fs.existsSync(cachedFile)) {
    try {
      table = JSON.parse(fs.readFileSync(cachedFile, 'utf8'));
    } catch {
      table = null;
    }
  }
  if (!table && fs.existsSync(absPath)) {
    // Fallback for untransformed JS files: compiled lines equal original source lines.
    const text = fs.readFileSync(absPath, 'utf8');
    const lineStarts = computeLineStarts(text);
    const origLines = lineStarts.map((_, idx) => idx + 1);
    table = { lineStarts, origLines };
  }
  lineMapCache.set(relPath, table);
  return table;
}

function offsetToLineIndex(lineStarts, offset) {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lineStarts[mid] <= offset) low = mid + 1;
    else high = mid - 1;
  }
  return Math.max(0, Math.min(lineStarts.length - 1, high));
}

function mergeRanges(ranges) {
  if (ranges.length <= 1) return ranges;
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [ranges[0]];
  for (let i = 1; i < ranges.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = ranges[i];
    if (curr[0] <= prev[1] + 1) {
      if (curr[1] > prev[1]) prev[1] = curr[1];
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

/**
 * Convert V8 precise block coverage for one script into merged 1-based original line ranges.
 * V8 nests count=0 sub-ranges inside count=1 outer ranges; we subtract zero-count blocks
 * before mapping surviving executed offsets to original source lines.
 */
function extractExecutedLineRanges(functions, table) {
  const executed = [];
  const skipped = [];
  for (const fn of functions) {
    for (const range of fn.ranges) {
      if (range.endOffset <= range.startOffset) continue;
      if (range.count > 0) executed.push([range.startOffset, range.endOffset]);
      else skipped.push([range.startOffset, range.endOffset]);
    }
  }
  if (executed.length === 0) return [];

  // Subtract zero-count ranges from executed ranges so unexecuted branches are not marked covered.
  let active = mergeRanges(executed);
  if (skipped.length > 0) {
    const holes = mergeRanges(skipped);
    const next = [];
    for (const [start, end] of active) {
      let cursor = start;
      for (const [hStart, hEnd] of holes) {
        if (hEnd <= cursor) continue;
        if (hStart >= end) break;
        if (hStart > cursor) next.push([cursor, hStart]);
        cursor = Math.max(cursor, hEnd);
        if (cursor >= end) break;
      }
      if (cursor < end) next.push([cursor, end]);
    }
    active = next;
  }

  const lineRanges = [];
  const { lineStarts, origLines } = table;
  for (const [start, end] of active) {
    const startIdx = offsetToLineIndex(lineStarts, start);
    const endIdx = offsetToLineIndex(lineStarts, Math.max(start, end - 1));
    const origStart = origLines[startIdx] ?? startIdx + 1;
    const origEnd = origLines[endIdx] ?? endIdx + 1;
    lineRanges.push(origStart <= origEnd ? [origStart, origEnd] : [origEnd, origStart]);
  }
  return mergeRanges(lineRanges);
}

/**
 * Jest environment active only when OROT_MOBILE_TEST_MAP_DIR is set.
 * Records per-test executed source line ranges and translation keys without
 * persisting any test output, error messages, or fixture values.
 */
class TestMapEnvironment extends NodeEnvironment {
  constructor(config, context) {
    super(config, context);
    this.testPath = context && context.testPath ? toRepoRelativePath(context.testPath) : null;
    this.mapDir = getTestMapDir();
    this.translationKeys = new Set();
    this.dynamicTranslationAccess = false;
  }

  async setup() {
    await super.setup();
    if (!this.mapDir || !this.testPath) return;
    const session = ensureProfilerSession();
    // Flush any coverage accumulated before this test file started.
    takePreciseCoverageSync(session);
    this.global.__OROT_TRACK_I18N_KEY__ = (key) => {
      this.translationKeys.add(key);
    };
    this.global.__OROT_TRACK_I18N_DYNAMIC__ = () => {
      this.dynamicTranslationAccess = true;
    };
  }

  async teardown() {
    if (this.mapDir && this.testPath && profilerSession) {
      const scripts = takePreciseCoverageSync(profilerSession);
      const files = Object.create(null);
      for (const script of scripts) {
        const absPath = normalizeScriptUrl(script.url);
        if (!absPath) continue;
        const relPath = toRepoRelativePath(absPath);
        if (!isTrackedSourcePath(relPath)) continue;
        const table = loadLineMap(this.mapDir, relPath, absPath);
        if (!table) continue;
        const ranges = extractExecutedLineRanges(script.functions, table);
        if (ranges.length === 0) continue;
        files[relPath] = files[relPath] ? mergeRanges(files[relPath].concat(ranges)) : ranges;
      }
      fs.mkdirSync(this.mapDir, { recursive: true });
      const record = {
        testFile: this.testPath,
        files,
        translationKeys: [...this.translationKeys].sort(),
        dynamicTranslationAccess: this.dynamicTranslationAccess,
      };
      const workerFile = path.join(this.mapDir, `worker-${process.pid}.ndjson`);
      fs.appendFileSync(workerFile, `${JSON.stringify(record)}\n`, 'utf8');
    }
    delete this.global.__OROT_TRACK_I18N_KEY__;
    delete this.global.__OROT_TRACK_I18N_DYNAMIC__;
    await super.teardown();
  }
}

module.exports = TestMapEnvironment;
module.exports.TestEnvironment = TestMapEnvironment;
module.exports.extractExecutedLineRanges = extractExecutedLineRanges;
module.exports.mergeRanges = mergeRanges;
