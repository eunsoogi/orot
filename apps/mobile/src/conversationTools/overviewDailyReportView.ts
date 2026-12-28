import {
  parseArtifactView,
  artifactViewCoverage,
  generatedArtifactViewReference,
  rejectsGeneratedArtifactViewRequest,
} from './artifactViewBuilder';
import { viewParameter } from './viewParameter';
import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { AiFeatureServices } from '../aiFeatures/integration/featureServiceTypes';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { readForDisplay } from '../aiFeatures/integration/openAnswerSource';
import { artifactExcerpt } from '../aiFeatures/integration/artifactExcerpt';
import { dailyReportConversationPresentation } from '../aiFeatures/integration/conversationDailyReportText';
import {
  jsonByteLength,
  stableJson,
} from '../aiFeatures/integration/evidenceUtils';
import { todayIdentity } from '../aiFeatures/integration/dailyReportTodayIdentity';
import { readOverviewDailyReport } from '../routes/overview/readOverviewDailyReport';
import type { ConversationToolPreparationOwner } from './conversationToolContext';

export type OverviewDailyReportLookup = Pick<
  NonNullable<AiFeatureServices['dailyReport']>,
  'lookup'
>;
export type CaptureOverviewDailyReportProtection = () => {
  isActive(): boolean;
  protectedDataAvailable(): Promise<boolean>;
} | null;
const view = 'overview_daily_report';

/** Add only today's protected settled Daily Report to the existing generated
 * catalog. The ordinary historical search and paging contracts stay unchanged. */
export function withOverviewDailyReportView(input: {
  base: EvidenceSearchTool;
  data: AiFeatureLocalData;
  registry: LocalEvidenceReferenceRegistry;
  feature: OverviewDailyReportLookup;
  owner: ConversationToolPreparationOwner;
  modelCurrent(): boolean;
  captureProtection: CaptureOverviewDailyReportProtection;
}): EvidenceSearchTool {
  const {
    base,
    data,
    registry,
    feature,
    owner,
    modelCurrent,
    captureProtection,
  } = input;
  const discover = data.summaryArtifactDiscovery;
  const properties = base.inputSchema.properties;
  if (
    base.id !== 'local-generated-artifacts' ||
    !discover ||
    !properties ||
    typeof properties !== 'object' ||
    Array.isArray(properties)
  )
    return base;
  const parseInput = parseArtifactView(base, candidate =>
    candidate === view ? view : undefined,
  );
  return {
    ...base,
    inputSchema: {
      ...base.inputSchema,
      properties: {
        ...properties,
        view: viewParameter(
          [view],
          'Use view=overview_daily_report for the current saved Daily Report shown on Overview. No older substitute when unavailable.',
        ),
      },
    },
    parseInput,
    async search(request) {
      if (request.input.view !== view) return base.search(request);
      const batch = (items: EvidenceBatch['items']): EvidenceBatch =>
        artifactViewCoverage(
          items,
          'generated_artifact',
          request.resultLimit,
          'overview_daily_report_unavailable',
        );
      const owns = () =>
        !owner.signal.aborted &&
        owner.operationRunId === request.operationRunId &&
        modelCurrent();
      if (
        !owns() ||
        request.signal.aborted ||
        !parseInput(request.input) ||
        rejectsGeneratedArtifactViewRequest(request)
      )
        return batch([]);
      const native = captureProtection();
      const identity = todayIdentity();
      if (!native || !identity) return batch([]);
      const current = (signal: AbortSignal) =>
        owns() &&
        !signal.aborted &&
        native.isActive() &&
        todayIdentity()?.key === identity.key;
      const confirmed = async (signal: AbortSignal) =>
        current(signal) &&
        (await native.protectedDataAvailable()) === true &&
        current(signal);
      const read = async (signal: AbortSignal) => {
        if (!(await confirmed(signal))) return;
        const discovery = await discover(registry);
        if (!(await confirmed(signal))) return;
        const resolved: {
          detail?: Awaited<ReturnType<typeof discovery.read>>;
        } = {};
        const displayed = await readOverviewDailyReport({
          identity,
          feature,
          signal,
          current: () => current(signal),
          async resolve(_identity, runId, revision, demand) {
            if (!(await confirmed(demand))) return { status: 'unavailable' };
            const found = await discovery.read(runId, demand);
            if (
              !found ||
              found.metadata.type !== 'daily_report' ||
              found.metadata.id !== runId ||
              !('identity' in found.metadata) ||
              stableJson(found.metadata.identity) !== stableJson(identity) ||
              !('dailyRevision' in found.metadata) ||
              found.metadata.dailyRevision !== revision ||
              found.sourceStatus !== 'current'
            )
              return { status: 'unavailable' };
            const links = new Set(found.sources.map(stableJson));
            if (
              found.content.hypotheses.some(section =>
                section.supportingEvidence.some(
                  link => !links.has(stableJson(link)),
                ),
              )
            )
              return { status: 'unavailable' };
            resolved.detail = found;
            return { status: 'current', sources: [...found.sources] };
          },
        });
        if (
          displayed?.status !== 'saved' ||
          !resolved.detail ||
          !(await confirmed(signal))
        )
          return;
        return { ...resolved.detail, saved: displayed.value };
      };
      const detail = await read(request.signal);
      if (!detail) return batch([]);
      const { metadata, saved } = detail;
      const excerpt = artifactExcerpt(
        metadata,
        // Use the same prompt-safe Daily sections as the retained answer.
        {
          hypotheses: dailyReportConversationPresentation(saved).sections.map(
            section => ({
              title: section.title,
              summary: section.content,
              uncertainty: '',
              missingData: [],
              supportingEvidence: [],
              contraryEvidence: [],
            }),
          ),
        },
        'current',
        [],
        request.executionLimits === 'unbounded',
        saved.context.identity.localDate,
      );
      const fits = (value: string) =>
        request.executionLimits === 'unbounded' ||
        jsonByteLength(value) <= request.maxPayloadBytes - 1024;
      const content = fits(excerpt.full) ? excerpt.full : excerpt.compact;
      if (!fits(content)) return batch([]);
      for (const id of await data.findIdentifiers(content, request.signal))
        registry.registerSensitiveIdentifier(id);
      let retired = false;
      const readSource = async (signal: AbortSignal) => {
        const latest = retired ? undefined : await read(signal);
        if (retired || latest?.metadata.revision !== metadata.revision) {
          retired = true;
          return { status: 'changed' as const };
        }
        return {
          status: 'available' as const,
          document: {
            sourceKind: 'generated_artifact' as const,
            metadata: latest.metadata,
            analysis: latest.content,
            sourceStatus: latest.sourceStatus,
          },
        };
      };
      if (
        !(await confirmed(request.signal)) ||
        (await readSource(request.signal)).status !== 'available'
      )
        return batch([]);
      return batch([
        registry.add({
          reference: generatedArtifactViewReference(
            metadata,
            'daily_report',
            view,
          ),
          content,
          readSource,
          openSaved: readForDisplay(
            async () =>
              (await (await discover(registry)).openSaved?.(metadata.id)) ?? {
                status: 'unavailable',
              },
          ),
          validate: async signal =>
            (await readSource(signal)).status === 'available',
        }),
      ]);
    },
  };
}
