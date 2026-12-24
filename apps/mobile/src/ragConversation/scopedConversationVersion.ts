// Freeze exact on-disk policy identities. A recognized identity conveys no permission.
const typedNumericBases = [
  '86p1',
  '87p1',
  '88p1',
  '89p1',
  '88-ordered-p1',
  '89-ordered-p1',
  '86p1-prefix',
  '88-ordered-p1-prefix',
  '89-ordered-p1-prefix',
];
const scopedBases = new Set([
  '75',
  '76',
  '84',
  '85',
  '84-ordered',
  '85-ordered',
  '75-prefix',
  '84-ordered-prefix',
  '85-ordered-prefix',
  '86',
  '87',
  '88',
  '89',
  '88-ordered',
  '89-ordered',
  ...typedNumericBases,
]);

/** Existing six-bit profiles always retain their exact historical instructions. */
export function scopedConversationVersion(version: string) {
  const match = /^79:([^:]+):([01]{6})(:no-page)?(:typed-operation)?$/u.exec(
    version,
  );
  if (!match || match[0] !== version || !scopedBases.has(match[1]!)) return;
  const profile = match[2]!;
  // The fourth bit is the persisted generated-evidence flag.
  if (match[3] && profile[3] !== '1') return;
  // The compact typed operation has its own guided identity, not additional permission.
  if (
    match[4] &&
    (profile[0] !== '1' || !typedNumericBases.includes(match[1]!))
  )
    return;
  return {
    base: match[1]!,
    profile,
    ...(match[3] ? { omitGeneratedPagination: true as const } : {}),
    ...(match[4] ? { typedNumeric: true as const } : {}),
  };
}
