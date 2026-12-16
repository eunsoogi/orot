/**
 * Drops every database key that native SQLCipher derived during this app run,
 * so the next connection derives its key again. The native function receives
 * and returns nothing; key material never reaches JavaScript.
 */
export function forgetDerivedDatabaseKeys(): void {
  const forget: unknown = Reflect.get(
    globalThis,
    '__orotForgetDerivedDatabaseKeys',
  );
  if (typeof forget === 'function') forget();
}
