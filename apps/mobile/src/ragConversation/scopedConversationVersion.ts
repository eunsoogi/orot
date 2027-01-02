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

/** Keep previous scoped profiles exact; `81` aligns fresh question, read and result guidance. */
export function scopedConversationVersion(version: string) {
  const match =
    /^(79|80|81):([^:]+):([01]{6})(:no-page)?(:typed-operation)?$/u.exec(
      version,
    );
  if (!match || match[0] !== version || !scopedBases.has(match[2]!)) return;
  const profile = match[3]!;
  // The fourth bit is the persisted generated-evidence flag.
  if (match[4] && profile[3] !== '1') return;
  // The compact typed operation has its own guided identity, not additional permission.
  if (
    match[5] &&
    (profile[0] !== '1' || !typedNumericBases.includes(match[2]!))
  )
    return;
  return {
    base: match[2]!,
    profile,
    ...(match[4] ? { omitGeneratedPagination: true as const } : {}),
    ...(match[5] ? { typedNumeric: true as const } : {}),
  };
}

/** A new hint-bearing task reconstructs the exact older profile before applying
 * one fresh request-specific instruction; no older identity gains a hint. */
export function conversationEvidenceIntentVersion(version: string) {
  const match =
    /^(81:[^:]+:[01]{6}(?::no-page)?(?::typed-operation)?):evidence-(record-aggregate|record-detail|general-knowledge|social)(:compact-presentation)?(:answer-first)?(:bound-actions)?(:citation-correction)?$/u.exec(
      version,
    );
  return match &&
    match[0] === version &&
    scopedConversationVersion(match[1]!) &&
    (!match[4] ||
      match[2] === 'social' ||
      (match[2] === 'general-knowledge' && match[5])) &&
    (!match[5] || match[4]) &&
    (!match[6] ||
      match[2] === 'record-aggregate' ||
      match[2] === 'record-detail')
    ? {
        base: match[1]!,
        kind: match[2]! as Exclude<
          import('@orot/agent-runtime').ConversationEvidenceIntent,
          'uncertain'
        >,
        ...(match[3] ? { compactPresentation: true as const } : {}),
        ...(match[4] ? { answerFirst: true as const } : {}),
        ...(match[5] ? { boundActions: true as const } : {}),
        ...(match[6] ? { citationCorrection: true as const } : {}),
      }
    : undefined;
}
