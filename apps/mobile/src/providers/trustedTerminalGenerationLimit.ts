type Limit = 'generation_length' | 'context_window';
const boundedTerminals = new WeakMap<object, Limit>();

/** Only a validated adapter terminal is marked. This metadata does not change the
 * legacy result value or survive serialization or reconstruction. */
export function carryTerminalGenerationLimit<T extends object>(
  value: T,
  limit?: Limit,
): T {
  if (limit) boundedTerminals.set(value, limit);
  return value;
}

export function readTerminalGenerationLimit(value: object) {
  return boundedTerminals.get(value);
}
