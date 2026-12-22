/** Synthetic recap runs for the selected recording over the shared tools. */
import { extractTranscriptRecap } from '@orot/agent-runtime';
import type { RecapInput } from '@orot/domain';
import type { LanguageModelProvider } from '@orot/model-runtime';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { chosen } from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import { execution, prepare, selectedText } from './recordingReviewFixtures';

export function recapInput(text = selectedText): RecapInput {
  return {
    recordingSourceId: chosen,
    appointmentId: 'visit-1',
    binding: { fingerprint: 'synthetic-binding', version: 1 },
    questions: [
      {
        id: 'question-1',
        appointmentId: 'visit-1',
        questionText: 'Synthetic prepared question?',
        revision: '2090-01-01T00:00:00Z',
      },
    ],
    segments: [
      {
        id: chosen + ':segment:r1',
        transcriptId: chosen + ':segment',
        recordingSourceId: chosen,
        segmentOrdinal: 0,
        revision: 1,
        text,
        language: 'en-US',
        recordingDurationMs: 1000,
        audioRange: { startMs: 0, endMs: 1000 },
        effectiveAt: '2090-01-02T00:00:00.000Z',
        recordedAt: '2090-01-02T00:00:00.000Z',
        ingestedAt: '2090-01-02T00:00:00.000Z',
        reviewState: { status: 'unreviewed' },
        provenance: {
          origin: 'derived',
          sourceRecordIds: [chosen],
          source: {
            system: 'synthetic-speech',
            sourceIdentifier: 'synthetic',
            sourceVersion: '1',
          },
        },
      },
    ],
  };
}

export function recapAnswer(quote: string, text = selectedText) {
  const start = text.indexOf(quote);
  const evidence = {
    segmentId: chosen + ':segment:r1',
    startOffset: start,
    endOffset: start + quote.length,
    quote,
  };
  return {
    text: JSON.stringify({
      recordingSourceId: chosen,
      appointmentId: 'visit-1',
      chunkIndex: 0,
      questions: [
        {
          questionId: 'question-1',
          status: 'evidence_found',
          questionEvidence: [evidence],
          answers: [
            {
              quotation: quote,
              summary: 'Synthetic answer.',
              speaker: 'unknown',
              inferredRole: 'uncertain',
              speakerUncertainty: 'The speaker is unknown.',
              evidence: [evidence],
            },
          ],
        },
      ],
    }),
    toolCalls: [],
    finishReason: 'complete',
  } as const;
}

export function recap(
  data: AiFeatureLocalData,
  provider: LanguageModelProvider,
  input: { recap?: RecapInput; isCurrent?: () => Promise<boolean> } = {},
) {
  const { tools, declaredResultTools } = prepare(data, 'recording-recap');
  return extractTranscriptRecap({
    input: input.recap ?? recapInput(),
    provider,
    consent: { authorize: async () => 'authorized' },
    signal: new AbortController().signal,
    isCurrent: input.isCurrent ?? (async () => true),
    tools,
    declaredResultTools,
    execution: execution('synthetic-recap-run', provider.id),
  });
}
