/**
 * Drops every database key that native SQLCipher derived during this app run,
 * so the next connection derives its key again. The native function receives
 * and returns nothing; key material never reaches JavaScript.
 */
export function forgetDerivedDatabaseKeys(): void {
  const driver: unknown = Reflect.get(globalThis, '__OPSQLiteProxy');
  if (typeof driver !== 'object' || driver === null) return;
  const forget: unknown = Reflect.get(driver, 'forgetDerivedDatabaseKeys');
  if (typeof forget === 'function') forget.call(driver);
}
