import { parseArtifactView, artifactViewBatch } from './artifactViewBuilder';
import { viewParameter } from './viewParameter';
import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { readConversationNextAppointment } from '../aiFeatures/integration/conversationNextAppointment';
import { jsonByteLength } from '../aiFeatures/integration/evidenceUtils';
import type { OverviewVisitSelection } from '../routes/overview/overviewVisitSelection';
import { querySchema } from './evidenceSearchQuery';
import type { ConversationToolPreparationOwner } from './conversationToolContext';

const view = 'next_appointment';

/** Adds a live-only view to the existing personal records tool, not a new tool
 * or a new disclosure scope. The native generation must not revive on unlock. */
export function withNextAppointmentView(
  base: EvidenceSearchTool,
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  owner: ConversationToolPreparationOwner,
  modelCurrent: () => boolean,
  displayed?: OverviewVisitSelection | null,
): EvidenceSearchTool {
  const source = data.nextAppointmentSource;
  if (base.id !== 'local-personal-records' || !source) return base;
  const protection = source.openProtection();
  if (!protection) return base;
  const parseInput = parseArtifactView(base, candidate =>
    candidate === view ? view : undefined,
  );
  return {
    ...base,
    inputSchema: {
      ...querySchema,
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 1000 },
        view: viewParameter(
          ['health_overview', view],
          'Use view=next_appointment to request the currently selected next appointment from At a Glance. Unavailable does not mean no appointment exists.',
        ),
      },
    },
    parseInput,
    async search(request) {
      if (request.input.view !== view) return base.search(request);
      if (!parseInput(request.input))
        throw new Error('The local evidence query is invalid.');
      // The source binds to the turn, not to the model run: saving the answer
      // reads it again after the graph has finished and aborted the run's signal.
      const ownerCurrent = () =>
        !owner.signal.aborted &&
        owner.operationRunId === request.operationRunId &&
        modelCurrent() &&
        (displayed === undefined || displayed?.current() === true) &&
        source.current();
      const current = () => ownerCurrent() && !request.signal.aborted;
      const batch = (
        items: EvidenceBatch['items'],
        gaps: string[],
      ): EvidenceBatch =>
        artifactViewBatch(items, searchedSourceIds => ({
          sourceKind: 'personal_record',
          searchedSourceIds,
          resultLimit: request.resultLimit,
          returnedCount: items.length,
          gaps,
          truncated: false,
          // A confirmed "no appointment" stays an ordinary gap.
          ...(!items.length && gaps.every(gap => gap.endsWith('_unavailable'))
            ? { unavailable: true as const }
            : {}),
        }));
      if (
        !current() ||
        !request.allowedScope.sourceKinds.includes('personal_record') ||
        request.allowedScope.sourceIds ||
        request.allowedScope.timeRange ||
        !Number.isSafeInteger(request.resultLimit) ||
        request.resultLimit < 1
      )
        return batch([], ['next_appointment_unavailable']);
      const result = await readConversationNextAppointment({
        data,
        registry,
        repository: source,
        displayed,
        signal: owner.signal,
        owner: {
          current: ownerCurrent,
          protectedDataAvailable: protection,
        },
      });
      if (result.status !== 'available' || !current())
        return batch(
          [],
          [
            `next_appointment_${result.status === 'no_eligible_appointment' && current() ? 'none' : 'unavailable'}`,
          ],
        );
      const item = result.item;
      // Keep the existing search payload cap as well as the exact-row scope.
      const found = batch([item], []);
      return jsonByteLength(found) <= request.maxPayloadBytes
        ? found
        : batch([], ['next_appointment_unavailable']);
    },
  };
}
