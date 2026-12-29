import type { JsonObject } from '@orot/model-runtime';
import type { TaskResponderContract, TaskResponderInput } from './contracts';

/** Exhaustive classification cites every item; ordinary answers cite only evidence they actually use. */
export function taskCitationSchema(
  ids: readonly string[],
  requireAll = false,
  constrainIds = false,
  embedded = false,
  appOwnedConsulted = false,
): JsonObject {
  return {
    type: 'array',
    description: requireAll
      ? 'Return every supplied evidenceId exactly once. This task classifies every supplied item.'
      : appOwnedConsulted
        ? 'The app retains an exact sole consulted source when available. For multiple sources, return only the evidenceId values actually used.'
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

/** Keep an optional mirror for exact, explicit codec compatibility, and where an
 * app-owned source leaves the model to choose among several consulted ones. */
export function taskCitationWire<TResult>(
  task: TaskResponderContract<TResult>,
  ids: readonly string[],
  derived: boolean,
): JsonObject {
  const appOwned = Boolean(task.appOwnedConsultedCitationIds);
  return derived && !appOwned && !task.acceptPartialEmbeddedCitationMirror
    ? {}
    : {
        citations: taskCitationSchema(
          ids,
          task.requireAllEvidenceCitations,
          task.constrainCitationIds,
          derived,
          appOwned,
        ),
      };
}

/** Ordinary results can derive their citations; exhaustive tasks cannot opt in. */
export function mayDeriveResultCitations<TResult>(task: TaskResponderContract<TResult>): boolean {
  return Boolean(
    (task.embeddedResultCitationIds || task.appOwnedConsultedCitationIds) &&
    !task.requireAllEvidenceCitations,
  );
}

/** Derive only a task-owned result mirror. Existing nested citations permit
 * an absent mirror (or the exact opted-in subset); a live app source may
 * supply an absent/empty mirror. The normal parser, binder and validator run. */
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
      (hasMirror && !task.acceptPartialEmbeddedCitationMirror && !task.appOwnedConsultedCitationIds)
    )
      return value;
    const result = value as { type: unknown; value: unknown; citations?: unknown };
    if (result.type !== 'result') return value;
    try {
      // A sole app-owned consulted source can supply a missing mirror. A
      // nonempty, malformed or unknown model mirror still binds verbatim.
      if (input && task.appOwnedConsultedCitationIds) {
        if (hasMirror && (!Array.isArray(result.citations) || result.citations.length))
          return value;
        const consulted = task.appOwnedConsultedCitationIds(result.value, input);
        if (consulted?.length) return { ...result, citations: consulted };
        if (hasMirror) return value;
      }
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
