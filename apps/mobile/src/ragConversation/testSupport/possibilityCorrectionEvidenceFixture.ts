import {
  providerSuccess,
  type JsonObject,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import type { answer } from './structuredPossibilityReportFixture';
import {
  healthContextFixture,
  window,
} from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { registerHealthContextEvidence } from '../../aiFeatures/integration/healthContextEvidence';
import type { RagConversationRunOptions } from '../service';

/** Give the mounted correction real, independently bound local evidence in each requested shape. */
export async function possibilityCorrectionEvidenceFixture(mode: string) {
  const f = await healthContextFixture(
    undefined,
    ':memory:',
    undefined,
    0,
    async repository => {
      if (mode !== 'mixed') return;
      const at = '2026-10-01T02:00:00Z';
      await repository.put('symptom_entry', {
        id: 'sterile-ordinary-description',
        description: 'Synthetic reported observation.',
        status: 'active',
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
        provenance: { origin: 'user_reported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
      });
    },
  );
  const { registry, item } = f;
  const extra =
    mode === 'mixed'
      ? registerHealthContextEvidence({
          registry,
          read: f.read,
          report: await f.read(window, ['symptoms']),
          scope: {
            kind: 'health_context_period',
            version: 1,
            topic: 'symptoms',
            window,
          },
        })
      : undefined;
  const items = mode === 'empty' ? [] : extra ? [item, extra] : [item];
  const chunks = items.map(row =>
    registry.toSearchChunk(row, row.content, { status: 'unreviewed' }),
  );
  const citations = items.map(row => row.evidenceId);
  const readEvidence: NonNullable<
    RagConversationRunOptions['loadCurrentEvidence']
  > = async () => ({
    batch: {
      items,
      coverage: [
        {
          sourceKind: 'personal_record',
          searchedSourceIds: items.map(row => row.sourceId),
          returnedCount: items.length,
          resultLimit: 4,
          gaps: [],
          truncated: false,
          selectionMethod: 'ranked_retrieval',
        },
      ],
      conflicts: [],
    },
    chunks,
  });
  return { ...f, chunks, citations, readEvidence };
}

export function possibilityCorrectionFixtureResponse(
  citations: readonly string[],
  body: typeof answer | string,
  guided = true,
) {
  const value: JsonObject = {
    type: 'result',
    value: {
      answerKind: 'grounded',
      answer: body,
      supportingEvidenceIds: [...citations],
    },
  };
  return providerSuccess<LanguageModelResponse>({
    text: JSON.stringify(value),
    ...(guided ? { structuredOutput: value } : {}),
    finishReason: 'complete',
    toolCalls: [],
  });
}
