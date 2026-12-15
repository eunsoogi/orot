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

/** Metadata-only preflight: this never invokes the returned photo loader. */
export function inspectDailySupplementRow(row: Row, signal: AbortSignal) {
  return readConversationEvidenceSource(descriptor(row), signal);
}

export async function openDailySupplementRow(
  row: Row,
  signal: AbortSignal,
  owned: () => boolean,
  recheck: (signal: AbortSignal) => Promise<readonly Row[]>,
): Promise<EvidenceSourceReadResult> {
  const admitted = async (active: AbortSignal) =>
    !active.aborted &&
    owned() &&
    (await recheck(active)).some(
      candidate => stableJson(candidate) === stableJson(row),
    ) &&
    !active.aborted &&
    owned();
  if (!(await admitted(signal))) return { status: 'missing' };
  const result = await readConversationEvidenceSource(descriptor(row), signal);
  if (!(await admitted(signal))) return { status: 'missing' };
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
            if (!(await admitted(imageSignal)) || !current()) return;
            const image = await photo.read(imageSignal);
            return image && current() && (await admitted(imageSignal))
              ? image
              : undefined;
          },
        },
      }),
    },
  };
}
