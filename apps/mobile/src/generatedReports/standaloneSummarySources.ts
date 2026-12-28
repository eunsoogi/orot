import type { SqlDatabase } from '@orot/storage';
import {
  fingerprintText,
  stableJson,
} from '../aiFeatures/integration/evidenceUtils';
import {
  readForDisplay,
  readOnPress,
} from '../aiFeatures/integration/openAnswerSource';
import {
  isPeriodSummarySource,
  type SavedSymptomSummary,
} from '../diseaseHypotheses/savedSummaries';
import { readHealthContextReport } from '../healthEvidence/healthContext/reader';
import { projectSavedArchivedCitations } from '../ragConversation/savedArchivedCitations';
import { acquireIndependentReadEpoch } from '../storage/protectedReadEpoch';
import {
  readStandaloneSavedHealthSummary,
  readStandaloneSavedHealthSummaryRow,
} from '../storage/standaloneSavedHealthSummary';
import type { StandaloneSummarySourceTarget } from './types';

function citedPeriodSources(saved: SavedSymptomSummary) {
  const cited = new Set(
    saved.analysis.hypotheses.flatMap(section =>
      [...section.supportingEvidence, ...section.contraryEvidence].map(
        stableJson,
      ),
    ),
  );
  return saved.sources.map(source =>
    isPeriodSummarySource(source) && cited.has(stableJson(source.reference))
      ? source
      : undefined,
  );
}

/** A saved summary can offer its original period selector without reading live
 * health data. The selected destination independently proves the saved body. */
export function standaloneSummarySourceLinks(
  saved: SavedSymptomSummary,
  serialized: string,
) {
  const citations = projectSavedArchivedCitations(
    citedPeriodSources(saved).map(source => source?.reference),
  ).filter(item => item.kind === 'personal_record');
  if (!citations.length) return {};
  return {
    conversationSources: {
      target: {
        turnId: saved.id,
        createdAt: saved.createdAt,
        standaloneSummaryRevision: fingerprintText(serialized),
      },
      citations,
    },
  };
}

export function createStandaloneSummarySources(
  database: SqlDatabase,
  isCurrentDatabase?: (owner: SqlDatabase) => boolean,
) {
  const unavailable = { status: 'unavailable' } as const;
  const find = async (
    target: StandaloneSummarySourceTarget,
    ordinal: number,
    signal: AbortSignal,
  ) => {
    if (signal.aborted || !isCurrentDatabase?.(database)) return;
    const epoch = acquireIndependentReadEpoch(database);
    if (!epoch) return;
    const current = () =>
      epoch.current() && !signal.aborted && isCurrentDatabase(database);
    try {
      if (!current()) return;
      const selected = await readStandaloneSavedHealthSummary(
        database,
        { id: target.turnId, createdAt: target.createdAt },
        signal,
      );
      const source = selected && citedPeriodSources(selected.saved)[ordinal];
      if (
        !selected ||
        fingerprintText(selected.serialized) !==
          target.standaloneSummaryRevision ||
        !source ||
        !current()
      )
        return;
      const { scope, reference } = source;
      return {
        reference,
        ownerCurrent: () => isCurrentDatabase(database),
        // The original period survives numeric edits. Never promote it to a
        // current model input or expose a different saved summary's locator.
        read: readForDisplay(async readSignal => {
          try {
            if (readSignal.aborted || !isCurrentDatabase(database))
              return unavailable;
            const revision = acquireIndependentReadEpoch(database);
            if (!revision) return unavailable;
            try {
              const snapshot: {
                report?: Awaited<ReturnType<typeof readHealthContextReport>>;
              } = {};
              await database.transaction(async tx => {
                const owner = await readStandaloneSavedHealthSummaryRow(tx, {
                  id: target.turnId,
                  createdAt: target.createdAt,
                });
                if (
                  owner?.serialized === selected.serialized &&
                  revision.current() &&
                  !signal.aborted &&
                  !readSignal.aborted
                )
                  snapshot.report = await readHealthContextReport(
                    tx,
                    scope.window,
                    [scope.topic],
                    readSignal,
                  );
              });
              const { report } = snapshot;
              if (!report) return unavailable;
              return !signal.aborted &&
                !readSignal.aborted &&
                revision.current() &&
                isCurrentDatabase(database)
                ? {
                    status: 'available',
                    document: {
                      sourceKind: 'health_context_period',
                      scope,
                      report,
                    },
                  }
                : unavailable;
            } finally {
              revision.dispose();
            }
          } catch {
            return unavailable;
          }
        }),
      };
    } finally {
      epoch.dispose();
    }
  };
  // Finding the source reads the database, and so does its own read later.
  return (...request: Parameters<typeof find>) =>
    readOnPress(request[2], () => find(...request), undefined);
}
