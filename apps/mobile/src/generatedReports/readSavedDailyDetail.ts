import { dailyReportPresentation } from '../aiFeatures/integration/conversationDailyReportText';
import { dailyReportSourceAvailability } from '../aiFeatures/integration/dailyReportSourceAvailability';
import {
  readDailyReportSourceCandidate,
  readSavedDailyReportArtifact,
} from '../storage/dailyReportArtifactValidation';
import { readHistoricalDailyBody } from '../storage/dailyReportHistoricalBody';
import {
  catalogRowOwner,
  fullRecordsDailyTap,
  selectedRecentSummary,
} from './catalogRowOwner';
import type { SqlDatabase } from '@orot/storage';
import type {
  GeneratedReportRow,
  GeneratedReportDetail,
  SavedDailySource,
} from './types';

/** Only the exact active run can offer a source gesture. A historical display
 * remains a saved narrative with metadata and never gains a live link. */
export async function readSavedDailyDetail(
  database: SqlDatabase,
  row: GeneratedReportRow,
  current: () => boolean,
  historicalDaily?: boolean,
  ownsRecords?: () => boolean,
): Promise<GeneratedReportDetail | null> {
  // Never substitute the current head. Only the owned full Records
  // tap can use the exact prospective supersession receipt.
  // Shown as saved: no record or Calendar re-read, whatever the Calendar
  // access now (it governs only reading the Calendar again).
  const selected = () =>
    current() &&
    ownsRecords?.() === true &&
    catalogRowOwner(row)?.() === true &&
    row.origin === 'summary' &&
    row.kind === 'daily_report' &&
    row.key === `summary:${row.id}` &&
    !row.unavailable &&
    (fullRecordsDailyTap(row) === database ||
      selectedRecentSummary(row)?.database === database);
  const state: {
    source?: SavedDailySource;
    result:
      | Awaited<ReturnType<typeof readSavedDailyReportArtifact>>
      | Awaited<ReturnType<typeof readHistoricalDailyBody>>;
  } = { result: null };
  await database.transaction(async tx => {
    if (!current()) return;
    state.result = await readSavedDailyReportArtifact(tx, row.id);
    if (state.result && selected()) {
      try {
        const candidate = await readDailyReportSourceCandidate(tx, row.id);
        if (
          candidate &&
          selected() &&
          candidate.runId === state.result.runId &&
          candidate.revision === state.result.revision &&
          candidate.report.generatedAt === row.createdAt &&
          candidate.context.identity.key === state.result.context.identity.key
        ) {
          const availability = dailyReportSourceAvailability(candidate.report);
          if (availability !== false)
            state.source = {
              target: {
                turnId: row.id,
                createdAt: row.createdAt,
                savedDailyReport: {
                  identity: candidate.context.identity,
                  runId: candidate.runId,
                  revision: candidate.revision,
                },
              },
              availability,
            };
        }
      } catch {
        // Refused source metadata must not poison the existing loose display.
      }
    }
    if (!state.result && historicalDaily && current())
      state.result = await readHistoricalDailyBody(tx, row, current);
  });
  if (!current() || !state.result) return null;
  return {
    ...(state.source && selected() && { savedDailySource: state.source }),
    paragraphs: [],
    dailyReportIdentity: state.result.context.identity,
    dailyReport: dailyReportPresentation({
      status: 'saved',
      ...state.result,
    }),
    savedDailySources: {
      savedSources: state.result.context.sourceSnapshot?.records.map(
        ({ source, occurrence }) => ({ source, occurrence }),
      ),
      timeZone: state.result.context.identity.timeZone,
    },
  };
}
