import type { EvidenceReference } from '@orot/agent-runtime';
import type { VisitQuestionConversationSource } from '@orot/domain';
import { readConversationEvidenceSource } from '../../agent/visitQuestions/conversationSources';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';
import type { dailyReportSupplementDisplayRows } from './dailyReportSupplementDisplay';
import { stableJson } from './evidenceUtils';
import { openKeptMeal } from './visitMealCitationOpening';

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

/** Read the source of a row for the person. The list of links and a press use
 * this same read, so a listed link opens. A meal opens as it is now, whatever
 * was edited since the report; the saved text of the row stays its link name.
 * No model, tool, new report or memory reads through here. */
export async function inspectDailySupplementRow(
  row: Row,
  signal: AbortSignal,
): Promise<EvidenceSourceReadResult> {
  const source = descriptor(row);
  if (source.kind !== 'meal_record')
    return readConversationEvidenceSource(source, signal);
  try {
    return await openKeptMeal(source, signal);
  } catch {
    // A failed read is unavailable; only a meal that is not kept is missing.
    return { status: 'unavailable' };
  }
}

export async function openDailySupplementRow(
  row: Row,
  signal: AbortSignal,
  owned: () => boolean,
  /** The rows of the exact report, or what became of that report. */
  recheck: (
    signal: AbortSignal,
  ) => Promise<readonly Row[] | 'changed' | 'missing'>,
): Promise<EvidenceSourceReadResult> {
  // Distinguish lookup/ownership failures from a replaced report, a removed
  // one, and a confirmed report revision without this row.
  const check = async (
    active: AbortSignal,
  ): Promise<'admitted' | 'changed' | 'missing' | 'unavailable'> => {
    if (active.aborted || !owned()) return 'unavailable';
    let rows: Awaited<ReturnType<typeof recheck>>;
    try {
      rows = await recheck(active);
    } catch {
      return 'unavailable';
    }
    if (active.aborted || !owned()) return 'unavailable';
    if (typeof rows === 'string') return rows;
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
