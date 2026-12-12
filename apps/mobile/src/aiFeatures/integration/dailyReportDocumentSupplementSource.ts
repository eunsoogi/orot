import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { medicalDocumentExamDate } from '../../medicalDocuments/medicalDocumentExamDate';
import { dailyReportDocumentPreviewLimit } from './dailyReportDocumentFacts';
import { stableJson, utf8ByteLength } from './evidenceUtils';

export type SpanFact = Readonly<{ index: number; text: string; stamp: string }>;
export const maxSupplementBytes = 4096;

/** Identify the same source and exact fact ordinal without opening a new corpus. */
export function admittedSpan(
  snapshot: DailyReportSnapshotResult,
  factSourceIndexes: readonly (readonly number[])[],
  day: DailyReportCalendarWindow,
  index: number,
): SpanFact | undefined {
  const positions = factSourceIndexes[index];
  if (positions?.length !== 1 || !day.dataWindow) return;
  const position = positions[0]!;
  const span = snapshot.values[position];
  const receipt = snapshot.sourceSnapshot.records[position];
  if (
    span?.kind !== 'evidence_span' ||
    receipt?.source !== 'evidence_span' ||
    span.record.id !== receipt.recordId ||
    span.record.text.length <= dailyReportDocumentPreviewLimit ||
    utf8ByteLength(span.record.text) > maxSupplementBytes
  )
    return;
  const firstTailUnit = span.record.text.charCodeAt(
    dailyReportDocumentPreviewLimit,
  );
  if (firstTailUnit >= 0xdc00 && firstTailUnit <= 0xdfff) return;
  const parentPosition = snapshot.values.findIndex(
    value =>
      value.kind === 'source_record' &&
      value.record.id === span.record.sourceRecordId,
  );
  const parent = snapshot.values[parentPosition];
  const parentReceipt = snapshot.sourceSnapshot.records[parentPosition];
  if (
    parent?.kind !== 'source_record' ||
    parent.record.sourceKind !== 'medical_document' ||
    parentReceipt?.source !== 'source_record' ||
    parentReceipt.recordId !== parent.record.id ||
    medicalDocumentExamDate(parent.record) !== day.identity.localDate ||
    parent.record.effectiveAt !== parentReceipt.occurrence.startInclusive ||
    parentReceipt.occurrence.startInclusive !==
      receipt.occurrence.startInclusive ||
    !receipt.revision ||
    !parentReceipt.revision
  )
    return;
  return {
    index,
    text: span.record.text,
    stamp: stableJson([
      receipt,
      parentReceipt,
      snapshot.sourceSnapshot.deletionGeneration,
    ]),
  };
}
