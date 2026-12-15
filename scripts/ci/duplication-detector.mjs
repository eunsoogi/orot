import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { matchesGlob } from 'node:path';

// Use the detector and tokenizer shipped with the pinned jscpd CLI. Importing the
// CLI itself also executes its entry point, including command-line parsing.
const require = createRequire(import.meta.url);
const jscpd = createRequire(require.resolve('jscpd'));
const { Detector, MemoryStore, getModeHandler } = jscpd('@jscpd/core');
const { getFormatByFile, tokenize, TokensMap } = jscpd('@jscpd/tokenizer');

export function productFormat(path, config) {
  const format = getFormatByFile(path, config.formatsExts);
  if (!config.format.includes(format)) return;
  if (!config.ignore.some((glob) => matchesGlob(path, glob))) return format;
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

const digest = (value) => createHash('sha256').update(value).digest('hex');

// jscpd 4 reads the token *after* each hashed window as its end. Supply
// a sentinel so the last window is visited, then report its real last token.
// This includes exactly 70 tokens at EOF without accepting 69 or a ninth line.
function inclusiveMap(id, text, tokens, format, options) {
  const frames = new TokensMap(id, text, [...tokens, tokens.at(-1)], format, options);
  let last = options.minTokens - 1;
  return {
    getFormat: () => format,
    next() {
      const frame = frames.next();
      if (!frame.done) frame.value.end = tokens[last++];
      return frame;
    },
  };
}

// A repeated token window can point back to an earlier occurrence. jscpd's
// last stored window is then not the end of the original. Verify the contiguous
// tokens from its first hit before counting lines or granting an allowance.
function confirmedPair({ duplicationA: a, duplicationB: b, format }, tokens, sources, config) {
  const original = sources.get(b.sourceId).findLast(({ offset }) => offset < b.start.line).tokens;
  const matched = [];
  for (let index = a.start.position; index <= a.end.position; index++) {
    const token = tokens[index];
    const other = original[b.start.position + matched.length];
    if (token.type !== other?.type || token.value !== other.value) break;
    matched.push([token.type, token.value]);
  }
  if (matched.length < config.minTokens) return;

  const location = ({ sourceId, start }, stream) => ({
    name: sourceId,
    start: start.line,
    end: stream[start.position + matched.length - 1].loc.end.line,
  });
  const firstFile = location(a, tokens);
  const secondFile = location(b, original);
  const lines = firstFile.end - firstFile.start + 1;
  if (Math.min(lines, secondFile.end - secondFile.start + 1) < config.minLines) return;
  return {
    format,
    firstFile,
    secondFile,
    lines,
    tokens: matched.length,
    fingerprint: digest(JSON.stringify(matched)),
  };
}

// Process a stable path order so a three-way match has the same first source
// on Linux and macOS. Separate ignored blocks cannot create a synthetic clone.
export async function detectDuplicates(files, config) {
  const duplicates = [];
  const problems = [];
  const store = new MemoryStore();
  const mode = getModeHandler(config.mode);
  const sources = new Map();
  let lines = 0;
  const options = {
    // The core validator uses end - start, while report ranges are inclusive.
    minLines: config.minLines - 1,
    minTokens: config.minTokens,
    hashFunction: digest,
  };
  for (const { path, format, content } of files) {
    const streams = [];
    sources.set(path, streams);
    const { blocks, problems: invalid } = sourceBlocks(path, content);
    problems.push(...invalid);
    if (invalid.length) continue;
    for (const { text, offset } of blocks) {
      lines += text.split('\n').length - Number(text.endsWith('\n'));
      const tokens = tokenize(text, format).filter(mode);
      if (tokens.length < config.minTokens) continue;
      for (const [index, token] of tokens.entries()) {
        for (const loc of [token.loc.start, token.loc.end]) {
          loc.line += offset;
          loc.position = index;
        }
      }
      streams.push({ offset, tokens });
      // TSX and TS use their own grammars but share a TypeScript match index.
      const language = format === 'tsx' ? 'typescript' : format;
      const tokenizer = {
        generateMaps: () => [inclusiveMap(path, text, tokens, language, options)],
      };
      const detector = new Detector(tokenizer, store, [], { ...options });
      const clones = await detector.detect(path, text, language);
      for (const clone of clones) {
        const pair = confirmedPair(clone, tokens, sources, config);
        if (pair) duplicates.push(pair);
      }
    }
  }
  store.close();
  const duplicatedLines = duplicates.reduce((sum, pair) => sum + pair.lines, 0);
  const percentage = lines ? Number(((100 * duplicatedLines) / lines).toFixed(2)) : 0;
  const total = {
    sources: sources.size,
    lines,
    duplicatedLines,
    clones: duplicates.length,
    percentage,
  };
  return { statistics: { total }, duplicates, problems };
}
