import { prepareDailyReportGraphFacts } from './dailyReportGraphFacts';
import { dailyReportGraphDocumentFacts } from './dailyReportGraphDocumentFacts';
import { bindDailyReportGraphDocumentTool } from './dailyReportGraphDocumentTool';
import { bindDailyReportGraphLinkTools } from './dailyReportGraphLinkTools';
import { bindDailyReportTaskTools } from './dailyReportTaskTools';
import { offerDailyReportTools } from './dailyReportToolOffer';
import { appDataReads } from '../../conversationTools/appDataReads';
import { isAllowlistedDailyOnDeviceSelection } from './dailyReportReadContinuation';
import { isOnDeviceAppDataProvider } from '../../agent/execution/appDataModelAllowlist';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../providers/selection/options';
import { hasSevereReportBloodPressure } from './dailyReportGuidance';
import type { prepareDailyReportFacts } from './dailyReportPreparedFacts';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import type { createDailyReportLiveProof } from './dailyReportLiveProof';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type {
  DailyReportRunInput,
  DailyReportServiceRequest,
} from './dailyReportTypes';
import type { SelectedAiResolution } from './provider';

/** The shared graph receives only tools owned by this report's selected model
 * and source scope, along with an on-device quote owner where admitted. */
export async function prepareDailyReportGraphExecution(
  input: DailyReportRunInput,
  request: DailyReportServiceRequest,
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
  day: DailyReportCalendarWindow,
  runId: string,
  snapshot: DailyReportSnapshotResult,
  prepared: Awaited<ReturnType<typeof prepareDailyReportFacts>>,
  external: Awaited<ReturnType<typeof prepareReportCalendar>> | undefined,
  proof: ReturnType<typeof createDailyReportLiveProof>,
  currentOwner: () => boolean,
) {
  const { revalidate } = proof;
  const allowAnalysis = !hasSevereReportBloodPressure(snapshot.values);
  const owns = () =>
    currentOwner() && input.conversationSupplement?.current() !== false;
  const readProven = async (signal: AbortSignal) =>
    (await revalidate(signal)) ? proof.proven : null;
  const local = !selected.remoteProcessing
    ? await dailyReportGraphDocumentFacts({
        snapshot,
        day: day,
        groups: prepared.factSourceIndexes,
        facts: prepared.providerFacts,
        data: input.data,
        signal: request.signal,
      })
    : undefined;
  const graph = prepareDailyReportGraphFacts({
    selected,
    snapshot,
    prepared,
    localFacts: local?.facts,
    external,
    supplement: input.conversationSupplement,
    current: owns,
    reproveAdmittedSources: readProven,
  });
  if (!graph)
    return { status: 'failed' as const, code: 'source_read_failed' as const };
  if (!graph.evidence.facts.some(({ fact }) => fact.role === 'evidence'))
    return { status: 'failed' as const, code: 'source_unavailable' as const };

  const native =
    allowAnalysis &&
    proof.refresh &&
    local &&
    input.openNativeDailyDocumentOwner &&
    isAllowlistedDailyOnDeviceSelection(
      selected,
      isOnDeviceAppDataProvider,
      APPLE_FOUNDATION_MODEL_SELECTION_ID,
    )
      ? input.openNativeDailyDocumentOwner({
          selected,
          runId,
          day: day.identity,
        })
      : undefined;
  const nativeCurrent = () => owns() && native?.current() !== false;
  const links =
    native && local && input.links
      ? bindDailyReportGraphLinkTools({
          access: input.links,
          day: day,
          snapshot,
          groups: prepared.factSourceIndexes,
          admitted: local.admitted,
          current: nativeCurrent,
          reprove: revalidate,
        })
      : undefined;
  const docDefinition =
    native && local
      ? offerDailyReportTools({
          toolCalling: true,
          onDevice: true,
          remoteProcessing: false,
          hasLinks: Boolean(links),
          boundScope: day.identity.key,
          nativeToolIntegerMinimum:
            selected.provider.capabilities.nativeToolIntegerMinimum === true,
        }).definitions.find(def => def.name === appDataReads.documents)
      : undefined;
  const documents =
    native && local && docDefinition
      ? bindDailyReportGraphDocumentTool(
          {
            day: day,
            groups: prepared.factSourceIndexes,
            admitted: local.admitted,
            seed: graph.evidence,
            data: input.data,
            current: nativeCurrent,
            reprove: readProven,
          },
          docDefinition,
        )
      : undefined;
  const tools =
    allowAnalysis && (selected.remoteProcessing || native)
      ? bindDailyReportTaskTools({
          selected,
          snapshot,
          factSourceIndexes: prepared.factSourceIndexes,
          remoteIndexMap: selected.remoteProcessing
            ? new Map(
                graph.indexes.map((canonical, ordinal) => [canonical, ordinal]),
              )
            : undefined,
          day: day,
          data: input.data,
          current: nativeCurrent,
          reprove: readProven,
          seed: graph.evidence,
        })
      : [];
  return {
    status: 'ready' as const,
    graph,
    native,
    nativeCurrent,
    links,
    documents,
    tools,
    owns,
    allowAnalysis,
  };
}
