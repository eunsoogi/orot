/** A commit moved the protected dataset generation while one report was read,
 * so the report was withheld. It says nothing about the requested window: any
 * health write advances the global generation. Callers may read again; a
 * changed window then shows as a different report revision. */
export class HealthContextChangedError extends Error {
  override readonly name = 'HealthContextChangedError';
}
