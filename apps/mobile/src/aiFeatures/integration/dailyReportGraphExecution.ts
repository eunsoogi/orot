import { prepareDailyReportGraphFacts } from './dailyReportGraphFacts';
import { dailyReportGraphDocumentFacts } from './dailyReportGraphDocumentFacts';
import { bindDailyReportGraphDocumentTool } from './dailyReportGraphDocumentTool';
import { bindDailyReportGraphLinkTools } from './dailyReportGraphLinkTools';
import { bindDailyReportTaskTools } from './dailyReportTaskTools';
import { offerDailyReportTools } from './dailyReportToolOffer';
import { unboundToolResults } from '../../conversationTools/offeredToolCompletion';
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
  extendedReadConsent: boolean,
) {
  const { revalidate } = proof;
  // Urgent guidance needs no further read before it is shown.
  const allowReads = !hasSevereReportBloodPressure(snapshot.values);
  const owns = () =>
    currentOwner() && input.conversationSupplement?.current() !== false;
  const readProven = async (signal: AbortSignal) =>
    (await revalidate(signal)) ? proof.proven : null;
  const projected = await dailyReportGraphDocumentFacts({
    snapshot,
    day: day,
    groups: prepared.factSourceIndexes,
    facts: prepared.providerFacts,
    data: input.data,
    signal: request.signal,
  });
  const graph = prepareDailyReportGraphFacts({
    selected,
    excludeDocumentFacts: !extendedReadConsent,
    snapshot,
    prepared,
    facts: projected.facts,
    external,
    supplement: input.conversationSupplement,
    current: owns,
    reproveAdmittedSources: readProven,
  });
  if (!graph)
    return { status: 'failed' as const, code: 'source_read_failed' as const };
  if (!graph.evidence.facts.some(({ fact }) => fact.role === 'evidence'))
    return { status: 'failed' as const, code: 'source_unavailable' as const };

  const ordinals = new Map(
    graph.indexes.map((canonical, ordinal) => [canonical, ordinal]),
  );
  const native =
    allowReads &&
    proof.refresh &&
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
    allowReads &&
    extendedReadConsent &&
    selected.provider.capabilities.toolCalling === true &&
    input.links
      ? bindDailyReportGraphLinkTools({
          access: input.links,
          day: day,
          snapshot,
          groups: prepared.factSourceIndexes,
          admitted: projected.admitted,
          ordinals,
          current: nativeCurrent,
          reprove: revalidate,
        })
      : undefined;
  const canQuoteDocuments =
    allowReads &&
    extendedReadConsent &&
    selected.provider.capabilities.toolCalling === true &&
    selected.provider.capabilities.structuredOutput === true;
  const docDefinition = canQuoteDocuments
    ? offerDailyReportTools({
        toolCalling: true,
        extendedReadConsent: true,
        boundScope: day.identity.key,
        nativeToolIntegerMinimum:
          selected.provider.capabilities.nativeToolIntegerMinimum === true,
      }).definitions.find(def => def.name === appDataReads.documents)
    : undefined;
  const documents =
    canQuoteDocuments && docDefinition
      ? bindDailyReportGraphDocumentTool(
          {
            day: day,
            groups: prepared.factSourceIndexes,
            admitted: projected.admitted,
            ordinals,
            seed: graph.evidence,
            data: input.data,
            current: nativeCurrent,
            reprove: readProven,
          },
          docDefinition,
        )
      : undefined;
  const tools = allowReads
    ? bindDailyReportTaskTools({
        selected,
        extendedReadConsent,
        snapshot,
        factSourceIndexes: prepared.factSourceIndexes,
        ordinals,
        day: day,
        data: input.data,
        current: nativeCurrent,
        reprove: readProven,
        seed: graph.evidence,
      })
    : [];
  const activeDocuments = documents?.tool.isAvailable?.()
    ? documents
    : undefined;
  const dailyOffer = offerDailyReportTools({
    toolCalling: selected.provider.capabilities.toolCalling === true,
    extendedReadConsent,
    boundScope: day.identity.key,
    nativeToolIntegerMinimum:
      selected.provider.capabilities.nativeToolIntegerMinimum === true,
  });
  const boundTools = dailyOffer.offer.select([
    ...tools,
    ...(activeDocuments ? [activeDocuments.tool] : []),
    ...(links?.tools ?? []),
  ]);
  const declaredResultTools = unboundToolResults(dailyOffer.offer, boundTools, {
    outsideConsent: () => true,
    definitions: dailyOffer.definitions.map(
      ({ name, description, inputSchema }) => ({
        id: name,
        description: description ?? name,
        inputSchema,
      }),
    ),
  });
  return {
    status: 'ready' as const,
    graph,
    native,
    nativeCurrent,
    links,
    documents: activeDocuments,
    tools,
    toolOrder: dailyOffer.offer.offered,
    declaredResultTools,
    owns,
  };
}
