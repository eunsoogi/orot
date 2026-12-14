/** Preserve spelling; infer the particle from the last meaningful character.
 * For ambiguous Latin names use the Korean reading of its final letter; unknown
 * scripts use 가. Trailing marks affect neither pronunciation nor name spelling.
 */
export function koreanSubjectName(name: string): string {
  const spoken = name.normalize('NFC').replace(/[\s\p{P}\p{S}]+$/u, '');
  const last = spoken.at(-1) ?? '';
  const code = last.codePointAt(0) ?? 0;
  const closed =
    code >= 0xac00 && code <= 0xd7a3
      ? (code - 0xac00) % 28 !== 0
      : /^[LMNR013678]$/i.test(last);
  return name + (closed ? '이' : '가');
}
