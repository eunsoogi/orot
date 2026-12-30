import type {
  GeneratedReportCitationSelection,
  GeneratedReportRow,
} from '../generatedReports/types';
import {
  bindCatalogDeletionSelection,
  bindRecentRemovalSelection,
  carryCatalogRowOwner,
  recentRemovalSelection,
} from '../generatedReports/catalogRowOwner';
import { replyFocus } from '../replyNotifications/replyFocus';
import type { AppRouteContentProps } from './AppProps';
import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { RecordingSourceRecord } from '../recording/recordingTypes';
import {
  RecordingSelectionProvider,
  useOptionalRecordingSelection,
} from '../recording/RecordingSelectionContext';

/** The detail route also shows one symptom record, under this prefix. */
export const symptomDetail = 'symptom-entry:';

const Context = createContext<{
  readonly sources: ReadonlyMap<string, string>;
  readonly select: (
    routeKey: string,
    sourceId: string,
    owner?: () => boolean,
  ) => void;
  readonly owners: ReadonlyMap<string, () => boolean>;
  readonly report: { routeKey: string; row: GeneratedReportRow } | null;
  readonly selectReport: (selection: {
    routeKey: string;
    row: GeneratedReportRow;
  }) => void;
  readonly reportSource: {
    routeKey: string;
    selected: GeneratedReportCitationSelection;
  } | null;
  readonly selectReportSource: (value: {
    routeKey: string;
    selected: GeneratedReportCitationSelection;
  }) => void;
} | null>(null);

/** Retain only source IDs per native route; document contents are read locally by their destination. */
export function RecordSourceNavigationProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const [sources, setSources] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  // Retain only the latest row's metadata, never its protected body.
  const [report, selectReport] = useState<{
    routeKey: string;
    row: GeneratedReportRow;
  } | null>(null);
  const [reportSource, selectReportSource] = useState<{
    routeKey: string;
    selected: GeneratedReportCitationSelection;
  } | null>(null);
  // The exact selected Records source owner, in memory only.
  const owners = useRef(new Map<string, () => boolean>()).current;
  const value = useMemo(
    () => ({
      sources,
      owners,
      report,
      selectReport,
      reportSource,
      selectReportSource,
      select: (routeKey: string, sourceId: string, owner?: () => boolean) => {
        if (owner) owners.set(routeKey, owner);
        else owners.delete(routeKey);
        setSources(current => new Map(current).set(routeKey, sourceId));
      },
    }),
    [owners, report, reportSource, sources],
  );
  return (
    <Context.Provider value={value}>
      <RecordingSelectionProvider>{children}</RecordingSelectionProvider>
    </Context.Provider>
  );
}

export function useRecordNav(
  actions: AppRouteContentProps['actions'],
  active: boolean,
  recordsTabAuthority: AppRouteContentProps['recordsTabAuthority'],
) {
  const sources = useContext(Context);
  const recording = useOptionalRecordingSelection();
  const isCurrent = () => active && (actions.ownership?.isCurrent() ?? true);
  return {
    active,
    recordsTabAuthority,
    ownership: actions.ownership,
    openRecentRecording(source: RecordingSourceRecord) {
      if (!recording || !isCurrent()) return;
      const route = actions.push('recording-review');
      if (!route) return;
      // The exact saved identity opens the existing local viewer without starting playback.
      recording.select({
        summary: {
          source,
          durationMs: source.recordingDurationMs ?? null,
          transcriptReviewState: 'unavailable',
        },
        autoPlay: false,
        recentRouteKey: route.key,
      });
    },
    sourceId: sources?.sources.get(actions.route.key),
    sourceOwner: sources?.owners.get(actions.route.key),
    report:
      sources?.report?.routeKey === actions.route.key
        ? sources.report.row
        : undefined,
    reportSource:
      sources?.reportSource?.routeKey === actions.route.key
        ? sources.reportSource.selected
        : undefined,
    openReportSource:
      sources && actions.route.name === 'generated-report-detail'
        ? (selection: GeneratedReportCitationSelection) => {
            if (!isCurrent()) return false;
            const route = actions.push('generated-report-source');
            if (!route) return false;
            const target = selection.target;
            const { turnId, createdAt } = target;
            sources.selectReportSource({
              routeKey: route.key,
              selected: carryCatalogRowOwner(selection, {
                target:
                  'visitQuestion' in target
                    ? {
                        turnId,
                        createdAt,
                        // Only exact stored identities are passed; the child
                        // reopens locally under its own route lease.
                        visitQuestion: target.visitQuestion,
                      }
                    : 'savedDailyReport' in target
                      ? {
                          turnId,
                          createdAt,
                          savedDailyReport: target.savedDailyReport,
                        }
                      : 'standaloneSummaryRevision' in target
                        ? {
                            turnId,
                            createdAt,
                            standaloneSummaryRevision:
                              target.standaloneSummaryRevision,
                          }
                        : {
                            turnId,
                            createdAt,
                            sessionId: target.sessionId,
                            sessionVersion: target.sessionVersion,
                          },
                ordinal: selection.ordinal,
              }),
            });
            return true;
          }
        : undefined,
    openReport:
      sources && ['generated-reports', 'root'].includes(actions.route.name)
        ? (row: GeneratedReportRow) => {
            if (!isCurrent()) return false;
            const route = actions.push('generated-report-detail');
            if (!route) return false;
            const { key, id, origin, kind, createdAt, unavailable } = row;
            const fromCatalog = actions.route.name === 'generated-reports';
            const recentRemoval = recentRemovalSelection(row);
            const removalVersion = fromCatalog
              ? row.removalVersion
              : recentRemoval?.version;
            const selected = carryCatalogRowOwner(row, {
              key,
              id,
              origin,
              kind,
              createdAt,
              unavailable,
              ...(removalVersion && { removalVersion }),
            });
            if (recentRemoval)
              bindRecentRemovalSelection(selected, recentRemoval);
            if (fromCatalog || recentRemoval)
              bindCatalogDeletionSelection(selected);
            sources.selectReport({ routeKey: route.key, row: selected });
            return true;
          }
        : undefined,
    openMemory: sources
      ? (memoryId: string, owner?: () => boolean) => {
          if (!isCurrent() || owner?.() === false) return;
          const route = actions.push('saved-memory-detail');
          if (route) sources.select(route.key, memoryId, owner);
        }
      : undefined,
    /** A changed record or memory, from the status line of an answer. */
    openChangedItem({
      kind,
      id,
    }: {
      readonly kind: string;
      readonly id: string;
    }) {
      const route = isCurrent() && actions.push('saved-memory-detail');
      if (route)
        sources?.select(
          route.key,
          kind === 'bookmark'
            ? id
            : `${kind === 'symptom_entry' ? symptomDetail : 'manual-history:'}${id}`,
        );
    },
    /** The message that a memory comes from, at its place in the conversation. */
    openConversationMessage(messageId: string) {
      if (isCurrent() && actions.push('conversation-follow-up'))
        replyFocus.set({ messageId, question: true });
    },
    openDocument: sources
      ? (sourceId: string, owner?: () => boolean) => {
          if (!isCurrent() || owner?.() === false) return;
          const route = actions.push('medical-document-detail');
          if (route) sources.select(route.key, sourceId, owner);
        }
      : undefined,
  };
}
