import { confirmAgentMemoryEvidenceIncarnation } from '../../storage/agentMemoryEvidenceIncarnation';
import { oncePerSentence } from '../../memory/noteSubject';
import { isProviderVisibleMemory } from '../../memory/providerVisibleMemory';
import { isAgentMemoryProvenance } from '@orot/agent-memory';
import type {
  AgentMemoryKind,
  AgentMemoryProvenance,
  AgentMemoryStorageAdapter,
  PersistedMemoryRecord,
} from '@orot/agent-memory';
import type { EvidenceItem, EvidenceReference } from '@orot/agent-runtime';
import type { EvidenceChunk } from '@orot/rag';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { fingerprint } from './evidenceUtils';

interface ValidMemoryMetadata {
  readonly kind: AgentMemoryKind;
  readonly provenance: AgentMemoryProvenance;
}

function validMetadata(value: unknown): ValidMemoryMetadata | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const meta = value as Record<string, unknown>;
  const kind = meta.kind;
  const provenance = meta.provenance;
  if (
    kind !== 'preference' &&
    kind !== 'reviewed_interaction' &&
    kind !== 'task_context'
  ) {
    return undefined;
  }
  return isAgentMemoryProvenance(provenance) ? { kind, provenance } : undefined;
}

/** Exact stock sensitive identifier inventory; it is not model evidence. */
function visitMemoryIdentifiers(
  records: readonly PersistedMemoryRecord[],
  visit: (identifier: string) => void,
) {
  for (const record of records) {
    if (typeof record.id === 'string') {
      visit(record.id);
    }
    if (!record.meta || typeof record.meta !== 'object') continue;
    const meta = record.meta as Record<string, unknown>;
    const provenance = meta.provenance;
    if (!provenance || typeof provenance !== 'object') continue;
    const sourceIds = (provenance as Record<string, unknown>).sourceIds;
    if (Array.isArray(sourceIds)) {
      for (const sourceId of sourceIds) {
        if (typeof sourceId === 'string') {
          visit(sourceId);
        }
      }
    }
  }
}

export function memorySensitiveIdentifiers(
  records: readonly PersistedMemoryRecord[],
) {
  const identifiers: string[] = [];
  visitMemoryIdentifiers(records, id => identifiers.push(id));
  return identifiers;
}

/** Registers memory and linked-record IDs before any local text can reach a model payload. */
export function registerMemoryIdentifiers(
  records: readonly PersistedMemoryRecord[],
  registry: LocalEvidenceReferenceRegistry,
) {
  visitMemoryIdentifiers(records, identifier =>
    registry.registerSensitiveIdentifier(identifier),
  );
}

function persistedSnapshot(record: PersistedMemoryRecord): unknown {
  return {
    id: record.id,
    text: record.text,
    meta: record.meta,
    createdAt: record.createdAt,
    reinforcements: record.reinforcements,
  };
}

function effectiveTime(createdAt: number): string | null {
  if (!Number.isFinite(createdAt) || Math.abs(createdAt) > 8.64e15) return null;
  return new Date(createdAt).toISOString();
}

/** Builds local-search chunks while preserving user-stated versus reviewed trust; malformed metadata remains a coverage gap. */
export async function buildMemoryEvidence(input: {
  readonly records: readonly PersistedMemoryRecord[];
  readonly storage: Pick<AgentMemoryStorageAdapter, 'listRecords'>;
  readonly registry: LocalEvidenceReferenceRegistry;
}): Promise<{
  readonly items: readonly EvidenceItem[];
  readonly chunks: readonly EvidenceChunk[];
  readonly excludedCount: number;
}> {
  let excludedCount = 0;
  const items: EvidenceItem[] = [];
  const chunks: EvidenceChunk[] = [];
  for (const record of oncePerSentence(input.records, ({ meta, text }) => ({
    memoryKey: meta?.memoryKey,
    text,
  }))) {
    const metadata = validMetadata(record.meta);
    // Nothing says what a row with a malformed key is.
    if (metadata && !isProviderVisibleMemory(record.meta?.memoryKey)) continue;
    if (!metadata || !record.id.trim() || !record.text.trim()) {
      excludedCount += 1;
      continue;
    }
    const createdAt =
      metadata.provenance.reviewState === 'user_stated'
        ? (metadata.provenance.sourceDates?.[0]?.date ?? null)
        : effectiveTime(record.createdAt);
    const revision = fingerprint(persistedSnapshot(record));
    const reference: EvidenceReference = {
      sourceKind: 'reviewed_memory',
      sourceId: record.id,
      sourceRevision: fingerprint({
        id: record.id,
        createdAt,
        kind: metadata.kind,
        provenance: metadata.provenance,
      }),
      evidenceId: record.id,
      evidenceRevision: revision,
      locator: {
        kind: 'agent_memory',
        memoryId: record.id,
        sourceIds: [...metadata.provenance.sourceIds],
      },
      effectiveTime: createdAt,
      reviewState:
        metadata.provenance.reviewState === 'user_stated'
          ? 'unreviewed'
          : 'reviewed',
    };
    const { item, chunk } = input.registry.addSearchPair(
      {
        reference,
        content: record.text,
        async readSource(signal) {
          // Reopen the persisted memory on citation tap instead of exposing the generation-time copy.
          if (signal.aborted) return { status: 'unavailable' };
          let currentRecords: readonly PersistedMemoryRecord[];
          try {
            currentRecords = await input.storage.listRecords();
          } catch {
            return { status: 'unavailable' };
          }
          const current = currentRecords.find(
            candidate => candidate.id === record.id,
          );
          if (!current) return { status: 'missing' };
          if (fingerprint(persistedSnapshot(current)) !== revision)
            return { status: 'changed' };
          return signal.aborted
            ? { status: 'unavailable' }
            : {
                status: 'available',
                document: { sourceKind: 'reviewed_memory', record: current },
              };
        },
        async validate(signal) {
          if (!(await confirmAgentMemoryEvidenceIncarnation(record, signal)))
            return false;
          const current = (await input.storage.listRecords()).find(
            candidate => candidate.id === record.id,
          );
          return Boolean(
            current &&
            fingerprint(persistedSnapshot(current)) === revision &&
            (await confirmAgentMemoryEvidenceIncarnation(record, signal)) &&
            !signal.aborted,
          );
        },
      },
      { status: 'unreviewed' },
    );
    items.push(item);
    // App-confirmed memory is still ranked conservatively as ordinary local text.
    chunks.push(chunk);
  }
  return { items, chunks, excludedCount };
}
