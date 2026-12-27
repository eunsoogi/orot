export const MAX_FEATURE_EVIDENCE_PAYLOAD_BYTES = 20 * 1024;

/** Counts serialized bytes without relying on TextEncoder availability in the native JS runtime. */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit <= 0x7f) bytes += 1;
    else if (unit <= 0x7ff) bytes += 2;
    else if (
      unit >= 0xd800 &&
      unit <= 0xdbff &&
      index + 1 < value.length &&
      value.charCodeAt(index + 1) >= 0xdc00 &&
      value.charCodeAt(index + 1) <= 0xdfff
    ) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

export function jsonByteLength(value: unknown): number {
  const serialized = JSON.stringify(value);
  return serialized === undefined ? 0 : utf8ByteLength(serialized);
}

export function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map(key => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(',')}}`;
}

/** Read the text of `stableJson` back. An absent value is written there as the
 * bare word `undefined`, which plain JSON cannot read. */
export function parseStableJson(text: string): unknown {
  const absent = '\u0000absent';
  return JSON.parse(
    text.replace(/"(?:[^"\\]|\\.)*"|undefined/gu, part =>
      part === 'undefined' ? JSON.stringify(absent) : part,
    ),
    (_, value) => (value === absent ? undefined : value),
  );
}

/* eslint-disable no-bitwise -- Local fingerprints detect changed snapshots without exporting source data. */
export function fingerprint(value: unknown): string {
  return fingerprintText(stableJson(value));
}

/** Hash the exact canonical text of a saved snapshot using UTF-16 code units. */
export function fingerprintText(text: string): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    const firstWord = first ^ code;
    const secondWord = second ^ code;
    // Split 0x01000193 and 0x85ebca6b into low products and shifted high
    // products. Each intermediate integer fits exactly in a JS number.
    // Keeping only the low 32 bits gives the original Math.imul result.
    first = (firstWord * 0x0193 + (firstWord << 24)) | 0;
    second = (secondWord * 0xca6b + ((secondWord * 0x85eb) << 16)) | 0;
  }
  return `${(first >>> 0).toString(16)}${(second >>> 0).toString(16)}`;
}
/* eslint-enable no-bitwise */
