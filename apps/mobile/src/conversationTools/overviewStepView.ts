import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { registerOverviewStepEvidence } from '../aiFeatures/integration/overviewStepEvidence';
import { jsonByteLength } from '../aiFeatures/integration/evidenceUtils';
import type { ConversationToolPreparationOwner } from './conversationTypedReadContribution';

const view = 'overview_steps';

export function withOverviewStepView(
  base: EvidenceSearchTool,
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  owner: ConversationToolPreparationOwner,
  modelCurrent: () => boolean,
): EvidenceSearchTool {
  const source = data.readOverviewStepSource;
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
      value.view !== view
    )
      return base.parseInput(value);
    if (Object.keys(value).some(key => key !== 'query' && key !== 'view'))
      return undefined;
    const plain = base.parseInput({
      query: 'query' in value ? value.query : undefined,
    });
    return plain ? { ...plain, view } : undefined;
  };
  return {
    ...base,
    description:
      base.description +
      ' Use view=overview_steps for the latest daily sum shown by the currently selected Steps widget. It is not pooled across sensors and unavailable does not mean zero.',
    inputSchema: {
      ...base.inputSchema,
      properties: {
        ...properties,
        view: { ...baseView, enum: [...baseView.enum, view] },
      },
    },
    parseInput,
    async search(request) {
      if (request.input.view !== view) return base.search(request);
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
            gaps: items.length ? [] : ['overview_steps_unavailable'],
            truncated: false,
            resultLimit: request.resultLimit,
            returnedCount: items.length,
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
