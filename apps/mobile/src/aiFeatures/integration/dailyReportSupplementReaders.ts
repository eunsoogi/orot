import { readMealPeriod } from '@orot/storage';
import { mealModelFact } from '../../healthEvidence/mealRecordEvidence';
import {
  dailyMealRevision,
  dailyMealNutritionRevisionHasDates,
  isDailyMealNutritionRevision,
} from './dailyReportMealNutrition';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { VisitQuestionConversationSource } from '@orot/domain';
import { readConversationEvidenceSource } from '../../agent/visitQuestions/conversationSources';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';
import type { dailyReportSupplementDisplayRows } from './dailyReportSupplementDisplay';
import { stableJson } from './evidenceUtils';

type Row = ReturnType<typeof dailyReportSupplementDisplayRows>[number];
type Reader = (signal: AbortSignal) => Promise<EvidenceSourceReadResult>;

/** Keep display handles out of the model registry, checkpoint and tool index. */
export function createDailySupplementReaders() {
  const readers = new WeakMap<EvidenceReference, Reader>();
  let nonce = 0;
  return {
    get(reference: EvidenceReference) {
      return readers.get(reference);
    },
    register(reader: Reader): EvidenceReference {
      const id = `daily-display-${++nonce}`;
      const reference: EvidenceReference = {
        sourceKind: 'personal_record',
        sourceId: id,
        sourceRevision: id,
        evidenceId: id,
        evidenceRevision: id,
        locator: { kind: 'daily_supplemental_display' },
        effectiveTime: null,
        reviewState: 'unknown',
      };
      readers.set(reference, reader);
      return reference;
    },
  };
}

/** Preserve the exact app-authored retained text; do not reconstruct an attachment
 * identity or look up another record using its date or description. */
function descriptor({ record, text }: Row): VisitQuestionConversationSource {
  const base = {
    id: record.recordId,
    revision: record.revision,
    occurredAt: record.occurrence.startInclusive,
  };
  if (record.source === 'meal')
    return { ...base, kind: 'meal_record', label: text };
  const separator = text.indexOf(': ');
  return {
    ...base,
    kind: 'conversation_photo',
    label: separator > 0 ? text.slice(0, separator) : text,
    observation: separator > 0 ? text.slice(separator + 2) : '',
  };
}

/** Open a new numerical claim only from the exact meal and nutrient snapshot.
 * Legacy names-only descriptors retain the shared Conversation reader. */
export async function inspectDailySupplementRow(
  row: Row,
  signal: AbortSignal,
): Promise<EvidenceSourceReadResult> {
  const source = descriptor(row);
  if (
    source.kind !== 'meal_record' ||
    !isDailyMealNutritionRevision(source.revision)
  )
    return readConversationEvidenceSource(source, signal);
  if (signal.aborted) return { status: 'unavailable' };
  try {
    const instant = Date.parse(source.occurredAt);
    if (!Number.isFinite(instant)) return { status: 'missing' };
    const { openLocalAgentMemoryDatabase } =
      require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
    const database = await openLocalAgentMemoryDatabase();
    if (signal.aborted) return { status: 'unavailable' };
    const { records } = await readMealPeriod(
      database,
      {
        fromInclusive: new Date(instant).toISOString(),
        toExclusive: new Date(instant + 1).toISOString(),
        limit: 20,
      },
      true,
    );
    if (signal.aborted) return { status: 'unavailable' };
    const record = records.find(item => item.id === source.id);
    if (!record?.nutrition) return { status: 'missing' };
    const dates = dailyMealNutritionRevisionHasDates(source.revision)
      ? record.localDates
      : undefined;
    if (dailyMealNutritionRevisionHasDates(source.revision) && !dates)
      return { status: 'missing' };
    const meal = mealModelFact(record);
    if (
      dailyMealRevision(meal, record.occurredAt, record.nutrition, dates) !==
      source.revision
    )
      return { status: 'missing' };
    return {
      status: 'available',
      document: { sourceKind: 'conversation_evidence', source, meal },
    };
  } catch {
    // Any storage failure is unavailable; confirmed absence or revision mismatch returns missing above.
    return { status: 'unavailable' };
  }
}

export async function openDailySupplementRow(
  row: Row,
  signal: AbortSignal,
  owned: () => boolean,
  recheck: (signal: AbortSignal) => Promise<readonly Row[]>,
): Promise<EvidenceSourceReadResult> {
  // Distinguish lookup/ownership failures from a confirmed report revision without this row.
  const check = async (
    active: AbortSignal,
  ): Promise<'admitted' | 'missing' | 'unavailable'> => {
    if (active.aborted || !owned()) return 'unavailable';
    let rows: readonly Row[];
    try {
      rows = await recheck(active);
    } catch {
      return 'unavailable';
    }
    if (active.aborted || !owned()) return 'unavailable';
    return rows.some(candidate => stableJson(candidate) === stableJson(row))
      ? 'admitted'
      : 'missing';
  };
  const before = await check(signal);
  if (before !== 'admitted') return { status: before };
  const result = await inspectDailySupplementRow(row, signal);
  if (result.status === 'unavailable') return result;
  const after = await check(signal);
  if (after !== 'admitted') return { status: after };
  if (
    result.status !== 'available' ||
    result.document.sourceKind !== 'conversation_evidence'
  )
    return result;
  const current = () => owned() && (result.retainedSourceCurrent?.() ?? true);
  const photo = result.document.photo;
  return {
    ...result,
    retainedSourceCurrent: current,
    document: {
      ...result.document,
      ...(photo && {
        photo: {
          ...photo,
          current,
          async read(imageSignal) {
            if ((await check(imageSignal)) !== 'admitted' || !current()) return;
            const image = await photo.read(imageSignal);
            return image &&
              current() &&
              (await check(imageSignal)) === 'admitted'
              ? image
              : undefined;
          },
        },
      }),
    },
  };
}
