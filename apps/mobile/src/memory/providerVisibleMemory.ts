import { isAgentMemoryProvenance } from '@orot/agent-memory';
import type {
  AgentMemoryService,
  PersistedMemoryRecord,
} from '@orot/agent-memory';
import {
  LOCAL_MEMORY_MAX_RESULTS,
  type LocalMemoryReader,
} from '@orot/agent-runtime';
import { oncePerSentence } from './noteSubject';

/** Every saved memory, also a note saved from conversation, can be read by a
 * model through a lookup. Only a row whose key is malformed is refused, because
 * nothing says what it is. Sending keeps each caller's own consent check. */
export function isProviderVisibleMemory(memoryKey?: unknown): boolean {
  return memoryKey === undefined || typeof memoryKey === 'string';
}

export function providerVisiblePersistedMemory(
  record: PersistedMemoryRecord,
): boolean {
  const meta = record.meta;
  return (
    isAgentMemoryProvenance(meta?.provenance) &&
    isProviderVisibleMemory(meta.memoryKey)
  );
}

// Pinned Rememori 0.7.0 uses max(limit * 8, 64) for HNSW candidates.
// Headroom must not move a small existing request above that search window.
const recallCandidateCeiling = 8;

/** Return one sentence once without losing a place on a small page: rank once,
 * reserve only a fixed extra local candidate window, drop malformed rows and
 * repeats, then apply the original result count. Do not expand large/unbounded
 * requests. */
async function recallVisible<Hit extends { memoryKey?: string; text: string }>(
  limit: number | undefined,
  recall: (candidateLimit?: number) => Promise<readonly Hit[]>,
): Promise<Hit[]> {
  const bounded =
    typeof limit === 'number' &&
    Number.isInteger(limit) &&
    limit >= 1 &&
    limit <= Math.min(LOCAL_MEMORY_MAX_RESULTS, recallCandidateCeiling);
  const candidateLimit = bounded
    ? Math.min(limit + LOCAL_MEMORY_MAX_RESULTS, recallCandidateCeiling)
    : 0;
  const candidates = await recall(bounded ? candidateLimit : undefined);
  const visible = oncePerSentence(
    (bounded ? candidates.slice(0, candidateLimit) : candidates).filter(hit =>
      isProviderVisibleMemory(hit.memoryKey),
    ),
    hit => hit,
  );
  return bounded ? visible.slice(0, limit) : visible;
}

export function providerVisibleMemoryReader(
  memory: LocalMemoryReader,
): LocalMemoryReader {
  return {
    recall: (query, options) =>
      recallVisible(options?.limit, candidateLimit =>
        memory.recall(
          query,
          candidateLimit === undefined
            ? options
            : { ...options, limit: candidateLimit },
        ),
      ),
  };
}

/** The graph's existing memory namespace has ranked, exact-key and filter-by-ID reads. */
export function providerVisibleAgentMemory(
  memory: AgentMemoryService,
): AgentMemoryService {
  function visible<Hit extends { memoryKey?: string }>(hit: Hit | null) {
    return hit && isProviderVisibleMemory(hit.memoryKey) ? hit : null;
  }
  return {
    getById: async id => visible(await memory.getById(id)),
    getByKey: async key => visible(await memory.getByKey(key)),
    recall: (query, options) =>
      recallVisible(options?.limit, candidateLimit =>
        memory.recall(
          query,
          candidateLimit === undefined
            ? options
            : { ...options, limit: candidateLimit },
        ),
      ),
    forgetByKey: (...args) => memory.forgetByKey(...args),
    remember: (...args) => memory.remember(...args),
    update: (...args) => memory.update(...args),
    forget: (...args) => memory.forget(...args),
    forgetBySourceId: (...args) => memory.forgetBySourceId(...args),
    forgetAll: (...args) => memory.forgetAll(...args),
    removeSource: (...args) => memory.removeSource(...args),
    close: (...args) => memory.close(...args),
  };
}
