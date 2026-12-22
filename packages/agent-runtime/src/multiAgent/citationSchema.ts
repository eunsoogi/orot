import type { JsonObject } from '@orot/model-runtime';
import type { TaskResponderContract, TaskResponderInput } from './contracts';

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

/** Keep the legacy optional mirror only for exact, explicit codec compatibility. */
export function taskCitationWire<TResult>(
  task: TaskResponderContract<TResult>,
  ids: readonly string[],
  derived: boolean,
): JsonObject {
  return derived && !task.acceptPartialEmbeddedCitationMirror
    ? {}
    : {
        citations: taskCitationSchema(
          ids,
          task.requireAllEvidenceCitations,
          task.constrainCitationIds,
          derived,
        ),
      };
}

/** Ordinary results can derive their citations; exhaustive tasks cannot opt in. */
export function mayDeriveResultCitations<TResult>(task: TaskResponderContract<TResult>): boolean {
  return Boolean(task.embeddedResultCitationIds && !task.requireAllEvidenceCitations);
}

/** Interpret only an absent mirror on the exact result envelope. The normal
 * parser, current-batch reference binder, and task validator still run.
 * Explicit opt-in also permits a supplied subset of those exact nested IDs. */
export function embeddedResultCitationDecoder<TResult>(
  task: TaskResponderContract<TResult>,
  input?: TaskResponderInput,
) {
  if (!mayDeriveResultCitations(task)) return undefined;
  return (value: unknown) => {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !Object.hasOwn(value, 'type') ||
      !Object.hasOwn(value, 'value')
    )
      return value;
    const hasMirror = Object.hasOwn(value, 'citations');
    if (
      Object.keys(value).length !== (hasMirror ? 3 : 2) ||
      (hasMirror && !task.acceptPartialEmbeddedCitationMirror)
    )
      return value;
    const result = value as { type: unknown; value: unknown; citations?: unknown };
    if (result.type !== 'result') return value;
    try {
      const citations = task.embeddedResultCitationIds?.(result.value, input);
      if (citations === undefined) return value;
      if (hasMirror) {
        const mirror = result.citations;
        if (
          !Array.isArray(mirror) ||
          mirror.length === 0 ||
          mirror.length >= citations.length ||
          new Set(mirror).size !== mirror.length ||
          Array.from(mirror).some((id) => typeof id !== 'string' || !citations.includes(id))
        )
          return value;
      }
      return { ...result, citations };
    } catch {
      return value;
    }
  };
}
