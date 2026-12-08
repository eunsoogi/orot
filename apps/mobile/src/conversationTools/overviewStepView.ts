import {
  isOverviewComparisonKind,
  overviewComparisonMetrics,
  overviewHeartRateComparisonView,
} from '../aiFeatures/integration/overviewStepChangeFact';
import {
  overviewWorkoutDurationContent,
  registerOverviewWorkoutDurationEvidence,
} from '../aiFeatures/integration/overviewWorkoutDurationEvidence';
import {
  overviewSleepEpisodeContent,
  registerOverviewSleepEpisodeEvidence,
} from '../aiFeatures/integration/overviewSleepEpisodeEvidence';
import {
  overviewBodyMassContent,
  registerOverviewBodyMassEvidence,
} from '../aiFeatures/integration/overviewBodyMassEvidence';
import {
  overviewStepChangeContent,
  registerOverviewStepChangeEvidence,
} from '../aiFeatures/integration/overviewStepChangeEvidence';
import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { registerOverviewStepEvidence } from '../aiFeatures/integration/overviewStepEvidence';
import { jsonByteLength } from '../aiFeatures/integration/evidenceUtils';
import type { ConversationToolPreparationOwner } from './conversationTypedReadContribution';

const view = 'overview_steps';
const bodyView = 'overview_body_mass';
const sleepView = 'overview_sleep_episode';
const durationView = 'overview_workout_duration';

// The heart-rate comparison is admitted only by the consent-bound typed tool.
const generalComparisons = Object.keys(overviewComparisonMetrics).filter(
  kind => kind !== overviewHeartRateComparisonView,
);

export function withOverviewStepView(
  base: EvidenceSearchTool,
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  owner: ConversationToolPreparationOwner,
  modelCurrent: () => boolean,
): EvidenceSearchTool {
  const source = data.readOverviewStepSource;
  const comparison = data.readOverviewStepChangeSource;
  const bodyMass = data.readOverviewBodyMassSource;
  const sleep = data.readOverviewSleepEpisodeSource;
  const duration = data.readOverviewWorkoutDurationSource;
  const { properties } = base.inputSchema;
  if (
    base.id !== 'local-personal-records' ||
    !source ||
    !properties ||
    typeof properties !== 'object' ||
    Array.isArray(properties) ||
    !('view' in properties)
  )
    return base;
  const baseView = properties.view;
  if (
    !baseView ||
    typeof baseView !== 'object' ||
    Array.isArray(baseView) ||
    !('enum' in baseView) ||
    !Array.isArray(baseView.enum)
  )
    return base;
  const parseInput: EvidenceSearchTool['parseInput'] = value => {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !('view' in value) ||
      (value.view !== view &&
        !(
          comparison &&
          value.view !== overviewHeartRateComparisonView &&
          isOverviewComparisonKind(value.view)
        ) &&
        !(bodyMass && value.view === bodyView) &&
        !(sleep && value.view === sleepView) &&
        !(duration && value.view === durationView))
    )
      return base.parseInput(value);
    if (Object.keys(value).some(key => key !== 'query' && key !== 'view'))
      return undefined;
    const plain = base.parseInput({
      query: 'query' in value ? value.query : undefined,
    });
    return plain ? { ...plain, view: value.view } : undefined;
  };
  return {
    ...base,
    description:
      base.description +
      ' Use view=overview_steps for the latest daily sum shown by the currently selected Steps widget. It is not pooled across sensors and unavailable does not mean zero.' +
      (comparison
        ? ' Use view=overview_steps_comparison for selected Steps Recent Changes and view=overview_body_mass_comparison for selected Body Mass Recent Changes, view=overview_workout_duration_comparison for selected Workouts Recent Changes, view=overview_sleep_comparison for selected Sleep Recent Changes, and view=overview_blood_pressure_comparison for selected Blood Pressure Recent Changes (systolic and diastolic separately, in mmHg). Each compares recorded-day averages across two complete weeks.'
        : '') +
      (sleep
        ? ' Use view=overview_sleep_episode for the current configured Sleep widget’s source-verified latest episode headline. No fallback chart or stage history.'
        : '') +
      (duration
        ? ' Use view=overview_workout_duration for the latest configured Workouts headline, the selected sensor’s complete admitted local-day duration. No generic workout history or fallback.'
        : ''),
    inputSchema: {
      ...base.inputSchema,
      properties: {
        ...properties,
        view: {
          ...baseView,
          enum: [
            ...baseView.enum,
            view,
            ...(comparison ? generalComparisons : []),
            ...(bodyMass ? [bodyView] : []),
            ...(sleep ? [sleepView] : []),
            ...(duration ? [durationView] : []),
          ],
        },
      },
    },
    parseInput,
    async search(request) {
      const selectedView = request.input.view;
      const comparing =
        selectedView !== overviewHeartRateComparisonView &&
        isOverviewComparisonKind(selectedView);
      const readingBodyMass = request.input.view === bodyView;
      const readingSleep = request.input.view === sleepView;
      const readingDuration = request.input.view === durationView;
      if (
        !comparing &&
        !readingBodyMass &&
        !readingSleep &&
        !readingDuration &&
        request.input.view !== view
      )
        return base.search(request);
      const current = () =>
        !request.signal.aborted &&
        !owner.signal.aborted &&
        owner.operationRunId === request.operationRunId &&
        modelCurrent();
      const batch = (items: EvidenceBatch['items']): EvidenceBatch => ({
        items,
        coverage: [
          {
            sourceKind: 'personal_record',
            searchedSourceIds: items.map(item => item.sourceId),
            gaps: items.length
              ? []
              : [
                  comparing
                    ? selectedView + '_unavailable'
                    : readingBodyMass
                      ? 'overview_body_mass_unavailable'
                      : readingSleep
                        ? 'overview_sleep_episode_unavailable'
                        : readingDuration
                          ? 'overview_workout_duration_unavailable'
                          : 'overview_steps_unavailable',
                ],
            truncated: false,
            resultLimit: request.resultLimit,
            returnedCount: items.length,
            // Reported to the model, but never blocks an answer from other evidence.
            ...(items.length ? {} : { unavailable: true as const }),
          },
        ],
        conflicts: [],
      });
      if (
        !current() ||
        !parseInput(request.input) ||
        !request.allowedScope.sourceKinds.includes('personal_record') ||
        request.allowedScope.sourceIds ||
        request.allowedScope.timeRange ||
        !Number.isSafeInteger(request.resultLimit) ||
        request.resultLimit < 1 ||
        !Number.isSafeInteger(request.maxPayloadBytes) ||
        request.maxPayloadBytes < 2048
      )
        return batch([]);
      if (readingDuration) {
        const result = await duration?.(request.signal, current);
        return result &&
          current() &&
          jsonByteLength(overviewWorkoutDurationContent(result)) <=
            request.maxPayloadBytes - 1024
          ? batch([registerOverviewWorkoutDurationEvidence(registry, result)])
          : batch([]);
      }
      if (readingSleep) {
        const result = await sleep?.(request.signal, current);
        return result &&
          current() &&
          jsonByteLength(overviewSleepEpisodeContent(result)) <=
            request.maxPayloadBytes - 1024
          ? batch([registerOverviewSleepEpisodeEvidence(registry, result)])
          : batch([]);
      }
      if (readingBodyMass) {
        const result = await bodyMass?.(request.signal, current);
        return result &&
          current() &&
          jsonByteLength(overviewBodyMassContent(result)) <=
            request.maxPayloadBytes - 1024
          ? batch([registerOverviewBodyMassEvidence(registry, result)])
          : batch([]);
      }
      if (comparing) {
        const result = await comparison?.(
          request.signal,
          current,
          selectedView,
        );
        return result &&
          current() &&
          jsonByteLength(overviewStepChangeContent(result)) <=
            request.maxPayloadBytes - 1024
          ? batch([registerOverviewStepChangeEvidence(registry, result)])
          : batch([]);
      }
      const result = await source(request.signal, current);
      if (
        !result ||
        !current() ||
        jsonByteLength(result.content) > request.maxPayloadBytes - 1024
      )
        return batch([]);
      return batch([registerOverviewStepEvidence(registry, result)]);
    },
  };
}
