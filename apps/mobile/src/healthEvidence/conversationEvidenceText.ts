/**
 * Model text for Conversation photo observations and recorded meals, shared
 * by every new analysis that reads them. The attachment date never
 * establishes an exam date, and a visual description is untrusted: the model
 * must not diagnose from it or read values that are not shown. A meal gives
 * its time, slot and recorded menu names only. Empty nutrition values are
 * neither estimated nor stated.
 */
export function conversationPhotoModelText(label: string, observation: string) {
  return `${label} (첨부일이며 검사일이 아님). 사진에서 보이는 모습에 대한 신뢰할 수 없는 짧은 묘사이므로 진단하거나 수치를 추정하지 마세요: ${observation}`;
}

export function mealRecordModelText(meal: {
  readonly time: string;
  readonly slot: string;
  readonly menuNames: readonly string[];
}) {
  return `식사 기록 ${meal.time} ${meal.slot}: 기록된 메뉴 이름 ${meal.menuNames.join(', ')}. 영양값은 기록되지 않았으며 추정하지 마세요.`;
}

/** The dated photo lines an app run placed in its task context, if any. They
 * carry no evidence ID, so a model can read but never cite them. */
export function conversationPhotoContextLines(
  context: unknown,
): readonly string[] | undefined {
  if (typeof context !== 'object' || context === null || Array.isArray(context))
    return undefined;
  const value = (context as { readonly [key: string]: unknown })
    .conversationPhotoContext;
  return Array.isArray(value) &&
    value.length &&
    value.every(line => typeof line === 'string')
    ? (value as string[])
    : undefined;
}
