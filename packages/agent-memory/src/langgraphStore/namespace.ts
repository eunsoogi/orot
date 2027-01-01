/** Applies LangGraph's namespace label rules and matching semantics to persisted items. */
import type { MatchCondition } from '@langchain/langgraph';

// Reuse the exact upstream store validation instead of duplicating separator rules.
import {
  InvalidNamespaceError,
  validateNamespace as validateStoreNamespace,
} from '@langchain/langgraph-checkpoint';

export function validateNamespace(
  namespace: unknown,
  allowEmpty = false,
): asserts namespace is string[] {
  if (!Array.isArray(namespace)) {
    throw new InvalidNamespaceError('Namespace must be an array of strings.');
  }
  validateStoreNamespace(namespace, { allowEmpty });
}

export function validateMatchConditions(conditions: MatchCondition[] | undefined): void {
  if (conditions === undefined) return;
  if (!Array.isArray(conditions)) throw new Error('Namespace match conditions must be an array.');
  for (const condition of conditions) {
    if (condition.matchType !== 'prefix' && condition.matchType !== 'suffix') {
      throw new Error(`Unsupported namespace match type: ${String(condition.matchType)}.`);
    }
    if (!Array.isArray(condition.path)) {
      throw new InvalidNamespaceError(
        'Namespace match paths must contain valid labels or wildcards.',
      );
    }
    // Match paths can contain '*' and may be empty; the official validator
    // preserves these forms while checking the upgraded separator contract.
    validateStoreNamespace(condition.path, { allowEmpty: true, allowReservedRoot: true });
  }
}

export function matchesPath(
  namespace: readonly string[],
  path: readonly (string | '*')[],
  type: 'prefix' | 'suffix',
): boolean {
  if (path.length > namespace.length) return false;
  const start = type === 'prefix' ? 0 : namespace.length - path.length;
  return path.every((part, index) => part === '*' || namespace[start + index] === part);
}

export function compareNamespaces(left: readonly string[], right: readonly string[]): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const compared = left[index]!.localeCompare(right[index]!);
    if (compared !== 0) return compared;
  }
  return left.length - right.length;
}
