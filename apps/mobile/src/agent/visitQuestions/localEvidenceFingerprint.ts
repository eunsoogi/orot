function stableValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') {
    const encoded = JSON.stringify(value);
    return `s${encoded.length}:${encoded}`;
  }
  if (typeof value === 'number') {
    const encoded = Object.is(value, -0) ? '-0' : String(value);
    return `n${encoded.length}:${encoded}`;
  }
  if (typeof value === 'boolean') return value ? 'b1' : 'b0';
  if (Array.isArray(value)) {
    return `a${value.length}:${Array.from(value, stableValue).join('')}`;
  }
  if (typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('Evidence revisions require plain data objects.');
    }
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map(key => {
        const encodedKey = JSON.stringify(key);
        const encodedValue = stableValue(
          (value as Record<string, unknown>)[key],
        );
        return `${encodedKey.length}:${encodedKey}${encodedValue.length}:${encodedValue}`;
      })
      .join('');
    return `o${Object.keys(value).length}:${entries}`;
  }
  throw new Error('Evidence revisions require serializable record values.');
}

/** Exact canonical values prevent collisions from bypassing local freshness checks. */
export function localEvidenceFingerprint(value: unknown): string {
  return `local-v2-${stableValue(value)}`;
}
