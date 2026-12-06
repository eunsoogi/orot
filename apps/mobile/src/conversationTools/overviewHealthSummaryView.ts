import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { jsonByteLength } from '../aiFeatures/integration/evidenceUtils';
import { overviewSummaryView } from './overviewSummaryReceipt';
import { readOverviewSummaryToolSource } from './readOverviewSummaryToolSource';

type Input = Omit<
  Parameters<typeof readOverviewSummaryToolSource>[0],
  'signal'
> & {
  readonly operationRunId: string;
};

function scopedSchema(base: EvidenceSearchTool) {
  const properties = base.inputSchema.properties as JsonObject | undefined;
  const existing = properties?.view as JsonObject | undefined;
  return {
    ...base.inputSchema,
    properties: {
      ...properties,
      view: {
        type: 'string',
        enum: [
          ...(Array.isArray(existing?.enum) ? existing.enum : []),
          overviewSummaryView,
        ],
      },
    },
  } satisfies JsonObject;
}

/** Extend the same generated-artifact tool; explicit view never falls back to ranked results. */
export function withOverviewHealthSummaryView(
  base: EvidenceSearchTool,
  input: Input,
): EvidenceSearchTool {
  if (base.id !== 'local-conversation-artifacts') return base;
  const parseInput: EvidenceSearchTool['parseInput'] = value => {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !('view' in value) ||
      value.view !== overviewSummaryView
    )
      return base.parseInput(value);
    if (Object.keys(value).some(key => key !== 'query' && key !== 'view'))
      return;
    const plain = base.parseInput({
      query: 'query' in value ? value.query : undefined,
    });
    return plain ? { ...plain, view: overviewSummaryView } : undefined;
  };
  return {
    ...base,
    description:
      base.description +
      ' Use view=overview_health_summary for the exact generated Health Information Summary currently shown in At a Glance. It is previous generated output, not a diagnosis or underlying records.',
    inputSchema: scopedSchema(base),
    parseInput,
    async search(request) {
      if (request.input.view !== overviewSummaryView)
        return base.search(request);
      const current = () =>
        !request.signal.aborted &&
        input.current() &&
        input.receipt.current() &&
        request.operationRunId === input.operationRunId;
      const batch = (items: EvidenceBatch['items']): EvidenceBatch => ({
        items,
        coverage: [
          {
            sourceKind: 'generated_artifact',
            searchedSourceIds: items.map(item => item.sourceId),
            gaps: items.length ? [] : ['overview_health_summary_unavailable'],
            truncated: false,
            resultLimit: request.resultLimit,
            returnedCount: items.length,
            // An unavailable view is reported to the model but does not block
            // an answer from the turn's other evidence.
            ...(items.length ? {} : { unavailable: true as const }),
          },
        ],
        conflicts: [],
      });
      if (
        !current() ||
        !parseInput(request.input) ||
        !request.allowedScope.sourceKinds.includes('generated_artifact') ||
        request.allowedScope.sourceIds ||
        request.allowedScope.timeRange ||
        !Number.isSafeInteger(request.resultLimit) ||
        request.resultLimit < 1 ||
        !Number.isSafeInteger(request.maxPayloadBytes) ||
        request.maxPayloadBytes < 2048
      )
        return batch([]);
      const selected = await readOverviewSummaryToolSource({
        ...input,
        current,
        signal: request.signal,
      }).catch(() => undefined);
      if (
        !selected ||
        !current() ||
        jsonByteLength(selected.content) > request.maxPayloadBytes - 1024
      )
        return batch([]);
      const read = (signal: AbortSignal) =>
        selected.read(signal).catch(() => undefined);
      const identifiers = await input.data
        .findIdentifiers(selected.content, request.signal)
        .catch(() => undefined);
      if (
        !identifiers ||
        !current() ||
        !(await read(request.signal)) ||
        !current()
      )
        return batch([]);
      for (const id of identifiers)
        input.registry.registerSensitiveIdentifier(id);
      const { metadata } = selected.detail;
      return batch([
        input.registry.add({
          reference: {
            sourceKind: 'generated_artifact',
            sourceId: metadata.id,
            evidenceId: metadata.id,
            sourceRevision: metadata.revision,
            evidenceRevision: metadata.revision,
            locator: {
              kind: 'generated_artifact',
              type: metadata.type,
              view: overviewSummaryView,
            },
            effectiveTime: null,
            reviewState: 'unreviewed',
          },
          content: selected.content,
          validate: async signal => Boolean(await read(signal)),
          async readSource(signal) {
            const fresh = await read(signal);
            return fresh
              ? {
                  status: 'available',
                  document: {
                    sourceKind: 'generated_artifact',
                    metadata: fresh.metadata,
                    analysis: fresh.content,
                    sourceStatus: fresh.sourceStatus,
                  },
                }
              : { status: 'changed' };
          },
        }),
      ]);
    },
  };
}
