import type { EvidenceBatch, EvidenceItem } from './evidenceContracts';
import { projectEvidenceReference, referencesFromBatch, serializedReferenceKey } from './evidence';
import { canonicalJson } from './protocol';

type Observation = readonly [
  tool: string,
  keys: readonly string[],
  coverage: EvidenceBatch['coverage'],
  conflicts: readonly string[],
  metadata?: unknown,
];

/** One checked read as private progress state. Query text and provider call IDs are
 * not part of it. */
export function nativeReadObservation(toolId: string, batch: EvidenceBatch): string {
  return canonicalJson([
    toolId,
    referencesFromBatch(batch).map(serializedReferenceKey).sort(),
    batch.coverage,
    batch.conflicts,
    ...(batch.readMetadata !== undefined ? [batch.readMetadata] : []),
  ]);
}

/** Preserve the exact checked references and coverage for positive read
 * provenance. Only the settlement owner calls this after accepting a search. */
export function rememberCompletedConversationRead<T>(
  context: import('./runtimeContext').RuntimeContext<T>,
  toolId: string,
  { items, coverage, conflicts }: EvidenceBatch,
) {
  if (context.options.conversationReply)
    context.completedConversationRead = nativeReadObservation(toolId, {
      items,
      coverage,
      conflicts,
    });
}

/** What a read told the run besides its records. The requested period, the page
 * cursor and the counts follow from the request, so they never prove progress: a
 * model can vary them forever without finding anything. */
function statements([, keys, coverage, conflicts, metadata]: Observation): string[] {
  return [
    ...(keys.length ? [] : [['nothing_found']]),
    ...coverage.flatMap((row) => [
      ...row.gaps.map((gap) => ['gap', gap]),
      ...(row.truncated ? [['truncated']] : []),
      ...(row.unavailable ? [['unavailable']] : []),
    ]),
    ...conflicts.map((conflict) => ['conflict', conflict]),
    ...(metadata !== undefined ? [['metadata', metadata]] : []),
  ].map((statement) => canonicalJson(statement));
}

/** A reader can issue a new receipt each time it returns the same record. */
const sameRecord = (a: EvidenceItem, b: EvidenceItem) =>
  a.content === b.content &&
  a.sourceKind === b.sourceKind &&
  a.sourceId === b.sourceId &&
  a.effectiveTime === b.effectiveTime &&
  a.effectiveDate === b.effectiveDate;

/** A read moves the report forward only when it returns a record, or states
 * something, that no earlier read of the same tool did. */
export function advancesNativeEvidence(input: {
  readonly observation: string;
  readonly batch: EvidenceBatch;
  /** Checked evidence before this read. */
  readonly known: readonly EvidenceItem[];
  readonly seen: Iterable<string>;
}): boolean {
  const parse = (value: string) => JSON.parse(value) as Observation;
  const current = parse(input.observation);
  const earlier = [...input.seen].map(parse).filter(([tool]) => tool === current[0]);
  const told = new Set(earlier.flatMap(statements));
  if (statements(current).some((statement) => !told.has(statement))) return true;
  if (input.batch.coverage.every((row) => row.noNewFindings === true)) return earlier.length === 0;
  const read = new Set(earlier.flatMap(([, keys]) => keys));
  return input.batch.items.some(
    (item) =>
      !input.known.some(
        (candidate) =>
          sameRecord(candidate, item) &&
          read.has(serializedReferenceKey(projectEvidenceReference(candidate))),
      ),
  );
}
