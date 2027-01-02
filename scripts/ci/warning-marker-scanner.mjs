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
export function createWarningMarkerScanner({
  deferWarning = () => false,
  deferSourceExcerpt = () => null,
} = {}) {
  const deferred = [];
  const pending = { stdout: '', stderr: '' };
  const excerpts = { stdout: null, stderr: null };
  let occurrences = 0;
  let acceptedOccurrences = 0;
  let blockingOccurrences = 0;

  function countLine(line, channel) {
    warningMarker.lastIndex = 0;
    // Normalize only the scanner input; the gate forwards the original bytes.
    const normalizedLine = line.replace(ansiControlSequence, '');
    const excerpt = excerpts[channel];
    excerpts[channel] = null;
    if (documentedAppIntentsNotice.test(normalizedLine)) {
      occurrences += 1;
      acceptedOccurrences += 1;
      return;
    }
    let lineOccurrences = 0;
    while (warningMarker.exec(normalizedLine)) lineOccurrences += 1;
    occurrences += lineOccurrences;
    blockingOccurrences += lineOccurrences;
    if (excerpt) {
      // Swift repeats a source diagnostic after its adjacent numbered three-line excerpt.
      const numbered = /^\s*(\d+)\s+\|.*$/.exec(normalizedLine);
      if (
        lineOccurrences === 0 &&
        numbered &&
        +numbered[1] === excerpt.nextLine &&
        excerpt.nextLine <= excerpt.sourceLine
      ) {
        excerpts[channel] = { ...excerpt, nextLine: excerpt.nextLine + 1 };
      } else if (lineOccurrences === 1 && excerpt.nextLine === excerpt.sourceLine + 1) {
        const caret = /^\s*\|([ ]+)(?:`-|\|-) warning: (.+)$/.exec(normalizedLine);
        if (caret && caret[1].length === excerpt.sourceColumn && caret[2] === excerpt.message) {
          deferred.push({ parent: excerpt.primary });
          return;
        }
      }
    }
    if (lineOccurrences === 1 && deferWarning(normalizedLine)) {
      const primary = { line: normalizedLine };
      deferred.push(primary);
      const origin = deferSourceExcerpt(normalizedLine);
      if (origin) excerpts[channel] = { ...origin, primary, nextLine: origin.sourceLine - 2 };
    }
  }

  return {
    scan(channel, chunk) {
      if (!(channel in pending)) throw new Error('Unknown warning output stream');
      const lines = (pending[channel] + chunk.toString('utf8')).split(/\r\n|\n|\r/);
      pending[channel] = lines.pop() ?? '';
      for (const line of lines) countLine(line, channel);
    },
    flush(channel) {
      if (!(channel in pending)) throw new Error('Unknown warning output stream');
      if (pending[channel]) countLine(pending[channel], channel);
      pending[channel] = '';
    },
    classifyDeferred(acceptWarning) {
      for (const entry of deferred.splice(0)) {
        entry.accepted = entry.parent ? entry.parent.accepted === true : acceptWarning(entry.line);
        if (entry.accepted) {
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
