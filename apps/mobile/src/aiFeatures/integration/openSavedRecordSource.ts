import type { RecordRepository } from '@orot/storage';
import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type {
  LocalHealthEvidenceRecord,
  LocalHealthEvidenceRepository,
} from '../../healthEvidence/localEvidenceRepository';
import type { AiFeatureLocalData } from './localData';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';

/** A link tapped in a saved result opens its records as they are now. The
 * result is history, so an edit never refuses the link; only a removed record
 * does. Nothing here registers evidence for a model or a new answer. */
export async function openSavedRecordSource(
  source: SavedRecordSummarySource,
  data: Pick<
    AiFeatureLocalData,
    'repository' | 'loadMemoryRecords' | 'manualHistory' | 'readMealTimeSource'
  >,
  signal: AbortSignal,
): Promise<EvidenceSourceReadResult> {
  const records: LocalHealthEvidenceRecord[] = [];
  const cited = source.reference.evidenceId;
  for (const { kind, id } of source.records) {
    if (signal.aborted) return { status: 'unavailable' };
    if (kind === 'reviewed_memory') {
      const record = (await data.loadMemoryRecords()).find(
        item => item.id === id,
      );
      return record
        ? {
            status: 'available',
            document: { sourceKind: 'reviewed_memory', record },
          }
        : { status: 'missing' };
    }
    if (kind === 'manual_history') {
      const evidence = await data.manualHistory.getEvidence(id);
      return evidence
        ? {
            status: 'available',
            document: { sourceKind: 'manual_history', evidence },
          }
        : { status: 'missing' };
    }
    if (kind === 'meal_record')
      return (
        (await data.readMealTimeSource?.({ id }, signal)) ?? {
          status: 'unavailable',
        }
      );
    const record = await data.repository.readRecord(kind, id, signal);
    if (record) records.push({ kind, record } as LocalHealthEvidenceRecord);
    // A removed supporting row leaves the cited one open.
    else if (id === cited) return { status: 'missing' };
  }
  if (signal.aborted) return { status: 'unavailable' };
  return records.length
    ? {
        status: 'available',
        document: { sourceKind: 'personal_record', records },
      }
    : { status: 'missing' };
}

/** The same rule for a saved visit question, which stores a span ID. */
export async function openSavedSpanSource(
  input: {
    readonly records: RecordRepository;
    readonly spanId: string;
    readonly sourceReader: Pick<LocalHealthEvidenceRepository, 'querySource'>;
  },
  signal: AbortSignal,
): Promise<EvidenceSourceReadResult> {
  const span = await input.records.evidenceSpans.get(input.spanId);
  if (!span) return { status: 'missing' };
  const result = await input.sourceReader.querySource(span.sourceRecordId, {
    signal,
  });
  if (signal.aborted) return { status: 'unavailable' };
  if (result.status === 'source_missing') return { status: 'missing' };
  return result.complete
    ? {
        status: 'available',
        document: { sourceKind: 'personal_record', records: result.records },
      }
    : { status: 'unavailable' };
}
