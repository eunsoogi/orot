import {
  parseArtifactView,
  artifactViewCoverage,
  registerConversationArtifactView,
  rejectsGeneratedArtifactViewScope,
} from './artifactViewBuilder';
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
  const parseInput = parseArtifactView(base, candidate =>
    candidate === view ? view : undefined,
  );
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
      const batch = (items: EvidenceBatch['items']): EvidenceBatch =>
        artifactViewCoverage(
          items,
          'generated_artifact',
          request.resultLimit,
          'prepared_visit_questions_unavailable',
        );
      if (
        !current() ||
        !parseInput(request.input) ||
        rejectsGeneratedArtifactViewScope(request.allowedScope) ||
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
        registerConversationArtifactView(
          input.registry,
          metadata,
          view,
          prepared,
          discovery,
        ),
      ]);
    },
  };
}
