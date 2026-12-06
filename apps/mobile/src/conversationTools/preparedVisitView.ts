import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import { readPreparedVisitToolSource } from './preparedVisitToolSource';
import { jsonByteLength } from '../aiFeatures/integration/evidenceUtils';

const view = 'prepared_visit_questions';

export function withPreparedVisitView(
  base: EvidenceSearchTool,
  input: Omit<Parameters<typeof readPreparedVisitToolSource>[0], 'signal'> & {
    readonly operationRunId: string;
  },
  read = readPreparedVisitToolSource,
): EvidenceSearchTool {
  if (base.id !== 'local-conversation-artifacts') return base;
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
      ' Use view=prepared_visit_questions for the exact current generated At a Glance visit card. A local saved preview is not a generated card.',
    inputSchema: {
      ...base.inputSchema,
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 240 },
        cursor: { type: 'string', maxLength: 64 },
        view: { type: 'string', enum: [view] },
      },
    },
    parseInput,
    async search(request) {
      if (request.input.view !== view) return base.search(request);
      const current = () =>
        !request.signal.aborted &&
        input.current() &&
        request.operationRunId === input.operationRunId;
      const batch = (items: EvidenceBatch['items']): EvidenceBatch => ({
        items,
        coverage: [
          {
            sourceKind: 'generated_artifact',
            searchedSourceIds: items.map(item => item.sourceId),
            gaps: items.length ? [] : ['prepared_visit_questions_unavailable'],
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
      // A failed protected read of the displayed card is an unavailable view,
      // like the sibling Summary and next-appointment views. Throwing here
      // would end the whole composer turn with the generic workflow failure
      // even though the model can still answer from its other evidence.
      const selected = await read({
        ...input,
        current,
        signal: request.signal,
      }).catch(() => undefined);
      if (
        !selected ||
        !current() ||
        !selected.current() ||
        jsonByteLength(selected.prepared.content) >
          request.maxPayloadBytes - 1024
      )
        return batch([]);
      const { prepared, detail, discovery } = selected;
      const { metadata } = detail;
      // Content is admitted only after its stored identifiers are registered for
      // redaction; an incomplete scan withholds the card instead of failing.
      const identifiers = await input.data
        .findIdentifiers(prepared.content, request.signal)
        .catch(() => undefined);
      if (!identifiers) return batch([]);
      for (const id of identifiers)
        input.registry.registerSensitiveIdentifier(id);
      if (
        !current() ||
        !(await prepared.revalidate(request.signal)) ||
        !current()
      )
        return batch([]);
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
              type: 'conversation_turn',
              view,
            },
            effectiveTime: null,
            reviewState: 'unreviewed',
          },
          content: prepared.content,
          async readSource(signal) {
            if (!(await prepared.revalidate(signal)))
              return { status: 'changed' };
            const fresh = await discovery.read(metadata.id, signal);
            if (
              !fresh ||
              fresh.metadata.revision !== metadata.revision ||
              fresh.sourceStatus !== 'current' ||
              !(await prepared.revalidate(signal))
            )
              return { status: 'changed' };
            return {
              status: 'available',
              document: {
                sourceKind: 'generated_artifact',
                metadata: fresh.metadata,
                conversation: fresh.content,
                sources: fresh.sources,
                sourceStatus: fresh.sourceStatus,
              },
            };
          },
          validate: prepared.revalidate,
        }),
      ]);
    },
  };
}
