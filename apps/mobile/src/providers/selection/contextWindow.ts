/** Only a positive whole input limit is a declaration. Missing or malformed
 * metadata must never remove an otherwise selectable catalog entry. */
export function declaredContextWindow(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? { contextWindowTokens: value }
    : {};
}
