import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import { medicalDocumentExamDate } from '../../medicalDocuments/medicalDocumentExamDate';
import { dailyReportDocumentPreviewLimit } from './dailyReportDocumentFacts';
import { stableJson, utf8ByteLength } from './evidenceUtils';

export type SpanFact = Readonly<{
  index: number;
  text: string;
  stamp: string;
  metadata: string;
  parentMetadata?: { index: number; metadata: string };
}>;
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
  const parentFact = factSourceIndexes.findIndex(
    group => group.length === 1 && group[0] === parentPosition,
  );
  return {
    index,
    text: span.record.text,
    ...(parentFact < 0
      ? {}
      : {
          parentMetadata: {
            index: parentFact,
            metadata: `Medical document: ${parent.record.title ?? 'untitled'}; exam=${medicalDocumentExamDate(parent.record)}; imported=${parent.record.ingestedAt}; at=${parentReceipt.occurrence.startInclusive}; origin=${parent.record.provenance.origin}`,
          },
        }),
    metadata: JSON.stringify({
      kind: 'document_excerpt',
      parentFact: parentFact >= 0 ? parentFact : undefined,
      ...(parentFact < 0
        ? {
            title: parent.record.title ?? null,
            examDate: medicalDocumentExamDate(parent.record),
            at: receipt.occurrence.startInclusive,
          }
        : {}),
      page: span.record.pageNumber ?? null,
      ...(receipt.occurrence.endExclusive
        ? { through: receipt.occurrence.endExclusive }
        : {}),
      origin: span.record.provenance.origin,
      textRequiresRead: true,
    }),
    stamp: stableJson([
      receipt,
      parentReceipt,
      snapshot.sourceSnapshot.deletionGeneration,
    ]),
  };
}
