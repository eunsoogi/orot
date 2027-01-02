import { rememberDailyReadOrigin } from './dailyReportReadScopeProof';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { LocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import type { ReportModelFact } from './dailyReportModelAnalysis';
import { dailyDocumentMetadataSlots } from './dailyReportDocumentQuoteEvidence';
import { dailyQuoteProject } from './dailyReportDocumentQuoteStage';
import {
  collectDailyReadOffers,
  markDailyDeferredFacts,
} from './dailyReportReadContinuation';

/** Use the same scoped document metadata projection before shared execution.
 * Deferred source contents are admitted only after the owned quote callback. */
export async function dailyReportGraphDocumentFacts(input: {
  snapshot: DailyReportSnapshotResult;
  day: DailyReportCalendarWindow;
  groups: readonly (readonly number[])[];
  facts: readonly ReportModelFact[];
  data: Pick<LocalEvidenceData, 'findIdentifiers'>;
  signal: AbortSignal;
}) {
  const { snapshot, day, groups, facts, data, signal } = input;
  const { admitted } = collectDailyReadOffers(snapshot, groups, day);
  rememberDailyReadOrigin(admitted, snapshot);
  const spans = [...admitted.values()].flatMap(read =>
    read.span ? [read.span] : [],
  );
  const documents = new Map(
    spans.flatMap(span => [
      [span.index, span.metadata] as const,
      ...(span.parentMetadata
        ? [[span.parentMetadata.index, span.parentMetadata.metadata] as const]
        : []),
    ]),
  );
  const projected = await dailyQuoteProject(data, signal)(snapshot.values)([
    ...documents.values(),
  ]);
  const metadata = new Map(
    [...documents.keys()].map((index, slot) => [index, projected[slot]!.text]),
  );
  const bareParents = dailyDocumentMetadataSlots({
    values: snapshot.values,
    groups,
  });
  return {
    admitted,
    facts: markDailyDeferredFacts(
      admitted,
      facts.map((fact, index) => ({
        ...fact,
        ...(metadata.has(index) ? { text: metadata.get(index)! } : {}),
        // An import parent is metadata, not a clinical passage. Its actual
        // delivered excerpt retains its own ordinal and the parent's lineage.
        ...(bareParents.has(index)
          ? { unavailableAsEvidence: true as const }
          : {}),
      })),
    ),
  };
}
