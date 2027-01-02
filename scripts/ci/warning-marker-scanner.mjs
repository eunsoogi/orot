const caseInsensitiveWarning = '[Ww][Aa][Rr][Nn][Ii][Nn][Gg]';
// Match line-leading React Native CLI `warn` output while keeping embedded
// standalone WARN case-sensitive so ordinary source text is not a diagnostic.
const warningMarker = new RegExp(
  `DVTAssertions: [Ww]arning|${caseInsensitiveWarning}:|^[ \t]*[Ww][Aa][Rr][Nn]\\b|(?:^|[^A-Za-z0-9_])WARN(?=$|[^A-Za-z0-9_])|\\[!\\]`,
  'g',
);
const ansiEscape = String.fromCharCode(0x1b);
const ansiControlSequence = new RegExp(`${ansiEscape}\\[[0-?]*[ -/]*[@-~]`, 'g');
// Xcode 27 emits this exact notice when no AppIntents.framework is linked; keep it visible but non-blocking.
const documentedAppIntentsNotice =
  /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} appintentsmetadataprocessor\[\d+:\d+\] warning: Metadata extraction skipped, no AppIntents\.framework dependency found$/;
/**
 * Count complete-line markers after joining chunks so split diagnostics match
 * their unsplit form.
 */
export function createWarningMarkerScanner({ deferWarning = () => false } = {}) {
  const deferred = [];
  const pending = { stdout: '', stderr: '' };
  let occurrences = 0;
  let acceptedOccurrences = 0;
  let blockingOccurrences = 0;

  function countLine(line) {
    warningMarker.lastIndex = 0;
    // Normalize only the scanner input; the gate forwards the original bytes.
    const normalizedLine = line.replace(ansiControlSequence, '');
    if (documentedAppIntentsNotice.test(normalizedLine)) {
      occurrences += 1;
      acceptedOccurrences += 1;
      return;
    }
    let lineOccurrences = 0;
    while (warningMarker.exec(normalizedLine)) lineOccurrences += 1;
    occurrences += lineOccurrences;
    blockingOccurrences += lineOccurrences;
    if (lineOccurrences === 1 && deferWarning(normalizedLine)) deferred.push(normalizedLine);
  }

  return {
    scan(channel, chunk) {
      if (!(channel in pending)) throw new Error('Unknown warning output stream');
      const lines = (pending[channel] + chunk.toString('utf8')).split(/\r\n|\n|\r/);
      pending[channel] = lines.pop() ?? '';
      for (const line of lines) countLine(line);
    },
    flush(channel) {
      if (!(channel in pending)) throw new Error('Unknown warning output stream');
      if (pending[channel]) countLine(pending[channel]);
      pending[channel] = '';
    },
    classifyDeferred(acceptWarning) {
      for (const line of deferred.splice(0)) {
        if (acceptWarning(line)) {
          blockingOccurrences -= 1;
          acceptedOccurrences += 1;
        }
      }
    },
    get occurrences() {
      return occurrences;
    },
    get acceptedOccurrences() {
      return acceptedOccurrences;
    },
    get blockingOccurrences() {
      return blockingOccurrences;
    },
  };
}
