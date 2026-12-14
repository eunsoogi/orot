/** Resolve the native owner only when an indexed page or selected source needs it. */
export function loadRecentSourceStorage() {
  return import('../storage/secureDatabase');
}
