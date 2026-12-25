import type { RecallHit } from 'rememori';
import type { AgentMemoryHit } from './types';
import { isAgentMemoryKind, isProvenance, metadataFrom } from './validation';

/** Ranked rows as hits. A row with incomplete metadata, a removed or replaced
 * source, or without a stored row any more is no hit. */
export function recallHits(
  hits: readonly RecallHit[],
  invalidatedSourceIds: ReadonlySet<string>,
  isStored: (id: string) => boolean,
): AgentMemoryHit[] {
  return hits.flatMap((hit) => {
    const { memoryKey, kind, provenance } = metadataFrom(hit.meta);
    if (typeof memoryKey !== 'string' || !isAgentMemoryKind(kind) || !isProvenance(provenance))
      return [];
    if (
      !isStored(hit.id) ||
      invalidatedSourceIds.has(hit.id) ||
      provenance.sourceIds.some((sourceId) => invalidatedSourceIds.has(sourceId))
    )
      return [];
    return [
      {
        memoryKey,
        id: hit.id,
        text: hit.text,
        score: hit.score,
        kind,
        provenance,
        createdAt: hit.createdAt,
      },
    ];
  });
}
