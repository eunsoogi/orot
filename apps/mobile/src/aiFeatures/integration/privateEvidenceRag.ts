import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';

type Rag = AiFeatureLocalData['rag'];
declare const storedIdentities: unique symbol;
/** An index that gets stored identities, never the aliases of a turn. Only
 * this file makes one, so a lookup cannot be built over the bare index. */
export type PrivateEvidenceRag = Rag & { readonly [storedIdentities]: true };
const rawAdapters = new WeakMap<Rag, Rag>();
/** One adapter for each registry: what was already indexed is remembered by
 * the adapter, so a second one would embed the same text again. */
const ownedAdapters = new WeakMap<
  LocalEvidenceReferenceRegistry,
  WeakMap<Rag, PrivateEvidenceRag>
>();

/** A turn-scoped registry must not send its aliases through a different owner.
 * The lookups call this themselves, whatever index their feature passes. */
export function privateEvidenceRagForTurn(
  rag: Rag,
  registry: LocalEvidenceReferenceRegistry,
): PrivateEvidenceRag {
  return createPrivateEvidenceRag(rawAdapters.get(rag) ?? rag, registry);
}

/** Keeps database deletion guards on real identities, then restores turn-local aliases for responders. */
export function createPrivateEvidenceRag(
  rag: Rag,
  registry: LocalEvidenceReferenceRegistry,
): PrivateEvidenceRag {
  const owned =
    ownedAdapters.get(registry) ?? new WeakMap<Rag, PrivateEvidenceRag>();
  ownedAdapters.set(registry, owned);
  const existing = owned.get(rag);
  if (existing) return existing;
  const adapter: Rag = {
    index: (chunks, options) =>
      rag.index(
        chunks.map(chunk => registry.localSearchChunk(chunk)),
        options,
      ),
    async search(query, chunks, limit, options) {
      const byId = new Map(chunks.map(chunk => [chunk.id, chunk]));
      const hits = await rag.search(
        query,
        chunks.map(chunk => registry.localSearchChunk(chunk)),
        limit,
        options,
      );
      return hits.flatMap(hit => {
        const chunk = byId.get(hit.chunk.id);
        return chunk ? [{ ...hit, chunk }] : [];
      });
    },
  };
  const wrapped = adapter as PrivateEvidenceRag;
  rawAdapters.set(wrapped, rag);
  owned.set(rag, wrapped);
  return wrapped;
}
