import type { JsonObject } from '@orot/model-runtime';
import type { TaskResponderContract } from './contracts';

/** Exhaustive classification cites every item; ordinary answers cite only evidence they actually use. */
export function taskCitationSchema(
  ids: readonly string[],
  requireAll = false,
  constrainIds = false,
  embedded = false,
): JsonObject {
  return {
    type: 'array',
    description: requireAll
      ? 'Return every supplied evidenceId exactly once. This task classifies every supplied item.'
      : embedded
        ? 'The app collects IDs from the result. Omit this repeat, or supply their exact unique union.'
        : 'Only evidenceId values actually used in this result. If the result contains nested evidence ID arrays, return their exact unique union. Never add unused IDs.',
    // Enums can encourage enumeration. Ordinary tasks must explicitly opt in;
    // citationReferences still binds every generated ID and rejects duplicates.
    items:
      (requireAll || constrainIds) && ids.length
        ? { type: 'string', enum: [...ids] }
        : { type: 'string' },
    ...(requireAll
      ? { minItems: ids.length, maxItems: ids.length }
      : ids.length
        ? {}
        : { maxItems: 0 }),
  };
}

function hasEmbeddedResultCitations<TResult>(task: TaskResponderContract<TResult>): boolean {
  return Boolean(task.embeddedResultCitationIds && !task.requireAllEvidenceCitations);
}

/** A completed ordinary task may omit a mirror from its advertised result wire. */
export function mayDeriveResultCitations<TResult>(task: TaskResponderContract<TResult>): boolean {
  return !task.keepResultCitationWire && hasEmbeddedResultCitations(task);
}

/** Interpret only an absent mirror on the exact result envelope. The normal
 * parser, current-batch reference binder, and task validator still run. */
export function embeddedResultCitationDecoder<TResult>(task: TaskResponderContract<TResult>) {
  if (!hasEmbeddedResultCitations(task)) return undefined;
  return (value: unknown) => {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.hasOwn(value, 'citations') ||
      !Object.hasOwn(value, 'type') ||
      !Object.hasOwn(value, 'value') ||
      Object.keys(value).length !== 2
    )
      return value;
    const result = value as { type: unknown; value: unknown };
    if (result.type !== 'result') return value;
    try {
      const citations = task.embeddedResultCitationIds?.(result.value);
      return citations === undefined ? value : { ...result, citations };
    } catch {
      return value;
    }
  };
}
