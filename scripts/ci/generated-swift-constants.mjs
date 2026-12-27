import { createHash } from 'node:crypto';

/** Replace one marked Swift region with a digest and base64 bytes, and nothing else. */
export function generate(native, [open, close], bytes, [digestName, bytesName], note) {
  const from = native.indexOf(open);
  const to = native.indexOf(close);
  if (
    from < 0 ||
    to < from ||
    native.indexOf(open, from + 1) >= 0 ||
    native.indexOf(close, to + 1) >= 0
  )
    throw new Error('The generated destination marker must be unique.');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const generated = [
    open,
    '    // ' + note,
    '    private static let ' + digestName + ' = "' + digest + '"',
    '    private static let ' + bytesName + ' =',
    ...bytes
      .toString('base64')
      .match(/.{1,96}/g)
      .map((row, index, rows) => '        "' + row + '"' + (index + 1 < rows.length ? ' +' : '')),
    close,
  ].join('\n');
  return {
    current: native,
    expected: native.slice(0, from) + generated + native.slice(to + close.length),
  };
}
