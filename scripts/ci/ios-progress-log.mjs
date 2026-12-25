/** The end of a log is enough to name the last action. */
const tailBytes = 64 * 1024;
const tailLines = 200;

const omittedLine = [
  // Command lines and settings, wherever a tool prints them.
  /^\s*(?:\/\S+\/)?(?:xcodebuild|xcrun|simctl|node|bash)\s+\S/,
  /\s-(?:xctestrun|destination|only-testing|resultBundlePath|derivedDataPath)\b/,
  /^\s*(?:export\s+)?"?[A-Z][A-Z0-9_]{2,}"?\s*=/,
];
const secrets = [
  /\b(?:gh[pousr]_|github_pat_|sk-)[A-Za-z0-9_-]{16,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
  /\bbearer\s+\S+/gi,
  /\b(?:\w+_)?(?:token|password|secret|authorization|api_?key)\b["']?\s*[:=]\s*\S+/gi,
];

/** Drop command arguments, environment values and anything shaped like a credential. */
export function logTail(text) {
  let block = false;
  const lines = [];
  for (const line of text.slice(-tailBytes).split('\n')) {
    if (/^(?:Command line invocation|Build settings from command line|User defaults)/.test(line))
      block = true;
    else if (block && !line.trim()) block = false;
    if (block || omittedLine.some((pattern) => pattern.test(line))) continue;
    let kept = line.replace(/"arguments":\s*\[[^\]]*\]/g, '"arguments":"omitted"');
    for (const pattern of secrets) kept = kept.replace(pattern, '[omitted]');
    lines.push(kept);
  }
  return lines.slice(-tailLines).join('\n');
}
