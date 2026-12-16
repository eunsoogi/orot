import { hash } from 'node:crypto';
import { createRequire } from 'node:module';
import { matchesGlob } from 'node:path';
import { isTestPair, sourceKind } from './duplication-policy.mjs';

// Use the token windows and tokenizer shipped with the pinned jscpd CLI. Importing the
// CLI itself also executes its entry point, including command-line parsing.
const require = createRequire(import.meta.url);
const jscpd = createRequire(require.resolve('jscpd'));
const { getModeHandler } = jscpd('@jscpd/core');
const { getFormatByFile, tokenize, TokensMap } = jscpd('@jscpd/tokenizer');

export function sourceFormat(path, config) {
  const kind = sourceKind(path);
  // The support trees also contain JavaScript mocks. Use the same grammar
  // as their TypeScript consumers without widening the product file set.
  const format =
    kind === 'support' && /\.(?:[cm]?js|jsx)$/.test(path)
      ? path.endsWith('.jsx')
        ? 'tsx'
        : 'typescript'
      : getFormatByFile(path, config.formatsExts);
  if (!config.format.includes(format)) return;
  if (config.ignore.some((glob) => matchesGlob(path, glob))) return;
  if (kind === 'product' && config.productIgnore.some((glob) => matchesGlob(path, glob))) return;
  return format;
}

// Validate even files shorter than the detection threshold. jscpd otherwise
// honors raw marker substrings, including inline or malformed directives.
export function sourceBlocks(path, source) {
  const lines = source.split(/\r?\n/);
  const blocks = [];
  const problems = [];
  let start = 0;
  let open;
  for (const [i, line] of lines.entries()) {
    if (!line.includes('jscpd:ignore')) continue;
    const match = line
      .trim()
      .match(/^(?:\/\*\s*jscpd:ignore-(start|end)\s*\*\/|\/\/\s*jscpd:ignore-(start|end))$/);
    const directive = match?.[1] ?? match?.[2];
    const fail = (message) => problems.push(`${path}:${i + 1}: ${message}`);
    if (directive === 'start') {
      if (open) fail('nested jscpd:ignore-start');
      if (!/^\s*\/\/\s*Intentional duplicate:\s*\S/.test(lines[i - 1] ?? ''))
        fail('expected an Intentional duplicate: reason immediately above jscpd:ignore-start');
      blocks.push({ offset: start, text: lines.slice(start, i - 1).join('\n') });
      open = i + 1;
    } else if (directive === 'end') {
      if (!open) fail('unmatched jscpd:ignore-end');
      else if (!lines.slice(open, i).join('').trim()) fail('empty ignored block');
      open = undefined;
      start = i + 1;
    } else fail('invalid jscpd:ignore marker');
  }
  if (open) problems.push(`${path}:${open}: missing jscpd:ignore-end`);
  blocks.push({ offset: start, text: lines.slice(start).join('\n') });
  return { blocks, problems };
}

const digest = (value) => hash('sha256', value);

// A jscpd window is a candidate. Extend only the start of each alignment,
// verifying actual token types and values and never counting overlapping
// regions within one block as two copies.
function confirmedPair(a, i, b, j, config) {
  if (i && j && a.values[i - 1] === b.values[j - 1]) return;
  const limit = Math.min(a.values.length - i, b.values.length - j, a === b ? i - j : Infinity);
  if (limit < config.minTokens) return;
  let length = 0;
  while (length < limit && a.values[i + length] === b.values[j + length]) length++;
  if (length < config.minTokens) return;

  const location = (stream, start) => ({
    name: stream.path,
    start: stream.starts[start],
    end: stream.ends[start + length - 1],
  });
  const firstFile = location(a, i);
  const secondFile = location(b, j);
  const lines = firstFile.end - firstFile.start + 1;
  const minLines = isTestPair(a.path, b.path) ? config.testMinLines : config.minLines;
  if (Math.min(lines, secondFile.end - secondFile.start + 1) < minLines) return;
  return {
    format: a.language,
    firstFile,
    secondFile,
    minLines,
    lines,
    tokens: length,
    fingerprint: digest('[' + a.values.slice(i, i + length).join(',') + ']'),
  };
}

// jscpd's default store remembers only one original per window. An eight-line
// test seen first could then mask a later product/product or support/test pair.
// Index every occurrence, retaining just its token identity and physical lines.
function indexBlock(index, stream, frames, config, duplicates) {
  let position = 0;
  const matches = new Map();
  for (const { id } of frames) {
    const previous = index.get(id);
    for (let hit = previous; hit; hit = hit.previous) {
      const pair = confirmedPair(stream, position, hit.stream, hit.position, config);
      if (!pair) continue;
      if (!matches.has(hit.stream)) matches.set(hit.stream, []);
      matches.get(hit.stream).push({ pair, first: position, second: hit.position });
    }
    index.set(id, { stream, position, previous });
    position++;
  }
  // Repetitive statements can match at multiple offsets. Drop only alignments
  // wholly contained on both sides, preserving separate copies in the same file.
  for (const candidates of matches.values()) {
    for (const { pair, first, second } of candidates) {
      const contained = candidates.some(
        (other) =>
          other.pair.tokens > pair.tokens &&
          other.first <= first &&
          other.second <= second &&
          other.first + other.pair.tokens >= first + pair.tokens &&
          other.second + other.pair.tokens >= second + pair.tokens,
      );
      if (!contained) duplicates.push(pair);
    }
  }
}

// TSX and TS use separate grammars but share a match index. An ignored
// block always splits the stream, so its neighbours cannot form a clone.
export function detectDuplicates(files, config) {
  const duplicates = [];
  const problems = [];
  const indexes = new Map();
  const mode = getModeHandler(config.mode);
  const options = { minTokens: config.minTokens, hashFunction: digest };
  const sourcesByKind = { product: 0, support: 0, test: 0 };
  let sources = 0;
  let lines = 0;
  for (const { path, format, content } of files) {
    sources++;
    sourcesByKind[sourceKind(path)]++;
    const { blocks, problems: invalid } = sourceBlocks(path, content);
    problems.push(...invalid);
    if (invalid.length) continue;
    const language = format === 'tsx' ? 'typescript' : format;
    if (!indexes.has(language)) indexes.set(language, new Map());
    for (const { text, offset } of blocks) {
      lines += text.split('\n').length - Number(text.endsWith('\n'));
      const tokens = tokenize(text, format).filter(mode);
      if (tokens.length < config.minTokens) continue;
      const stream = {
        path,
        language,
        values: tokens.map(({ type, value }) => JSON.stringify([type, value])),
        starts: Uint32Array.from(tokens, (token) => token.loc.start.line + offset),
        ends: Uint32Array.from(tokens, (token) => token.loc.end.line + offset),
      };
      // jscpd 4 expects a token after each window. The sentinel includes the
      // window ending at EOF but never appears in the verified token stream.
      const frames = new TokensMap(path, text, [...tokens, tokens.at(-1)], language, options);
      indexBlock(indexes.get(language), stream, frames, config, duplicates);
    }
  }
  const duplicatedLines = duplicates.reduce((sum, pair) => sum + pair.lines, 0);
  const percentage = lines ? Number(((100 * duplicatedLines) / lines).toFixed(2)) : 0;
  const total = {
    sources,
    lines,
    duplicatedLines,
    clones: duplicates.length,
    percentage,
  };
  return { statistics: { total, sourcesByKind }, duplicates, problems };
}
