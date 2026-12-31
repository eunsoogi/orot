/** Native statement cache and owner lifecycle of the period reader, each with an isolated encrypted file. */
export async function runHealthContextPersistenceTestOperation(
  identifier: unknown,
  mode: unknown,
) {
  if (mode === 'native-owner-lifecycle') {
    const { runNativeCacheOwnerOperation } =
      await import('./nativeCacheOwnerOperation');
    return runNativeCacheOwnerOperation();
  }
  if (mode === 'native-statement-cache') {
    const { runNativePeriodCacheOperation } =
      await import('./nativePeriodCacheOperation');
    return runNativePeriodCacheOperation(identifier);
  }
  throw new Error('Unknown health context persistence mode');
}
