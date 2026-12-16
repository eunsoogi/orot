import { extractTranscriptRecap } from '@orot/agent-runtime';
import type { EncounterTranscript } from '@orot/agent-runtime';
import type { RecapInput } from '@orot/domain';
import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import { extractEncounterCandidates } from '../../agent/encounter/extraction';
import { EVIDENCE_WORKFLOW_BUDGET } from '../../agent/evidenceWorkflowBudget';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { conversationGeneratedTools } from '../../aiFeatures/integration/conversationGeneratedTools';
import { toolsFor } from '../../aiFeatures/integration/featureServiceExecution';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import {
  chosen,
  other,
  withRecordings,
} from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import { conversationToolDeclarations } from '../conversationToolDeclarations';
import { offerConversationTools } from '../conversationToolOffer';
import {
  describeRecordingReviewToolRequest,
  prepareRecordingReviewTools,
  type RecordingReviewFeature,
} from '../recordingReviewTools';
import { createSelectedRecordingTranscriptTool } from '../selectedRecordingTranscriptTool';

const selectedText = 'Synthetic transcript selected revision';
const transcriptRead = conversationToolDeclarations.recordingTranscript.id;
const scope = {
  sourceKinds: ['personal_record' as const],
  sourceIds: [chosen],
};

function prepare(
  data: AiFeatureLocalData,
  feature: RecordingReviewFeature = 'recording-candidates',
  sourceId = chosen,
) {
  return prepareRecordingReviewTools({
    feature,
    toolCalling: true,
    onDevice: true,
    data,
    scope,
    recording: {
      sourceId,
      current: () => true,
      isCurrent: async () => true,
    },
  });
}

/** A scripted model: each reply is chosen from the request it receives. */
function scripted(
  reply: (
    request: LanguageModelRequest,
    index: number,
  ) => LanguageModelResponse,
) {
  const requests: LanguageModelRequest[] = [];
  const provider: LanguageModelProvider = {
    id: 'synthetic-review',
    kind: 'language-model',
    displayName: 'Synthetic review model',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: true,
    },
    async generate(request) {
      requests.push(request);
      return providerSuccess(reply(request, requests.length - 1));
    },
  };
  return { provider, requests };
}

const call = (name: string, query = 'selected') =>
  ({
    text: '',
    toolCalls: [{ id: 'call-1', name, arguments: { query } }],
    finishReason: 'tool_calls',
  }) as const;

const toolResult = (request: LanguageModelRequest) =>
  JSON.stringify(request.messages.filter(message => message.role === 'tool'));

function transcript(text = selectedText): EncounterTranscript {
  return {
    sourceId: chosen,
    segments: [
      {
        id: chosen + ':segment:r2',
        transcriptId: chosen + ':segment',
        revision: 2,
        text,
        effectiveAt: '2090-01-02T00:00:00.000Z',
        audioRange: { startMs: 0, endMs: 1000 },
      },
    ],
  };
}

function candidates(quote: string, segmentId = chosen + ':segment:r2') {
  return {
    text: JSON.stringify({
      type: 'result',
      value: {
        candidates: [
          {
            kind: 'plan',
            text: 'Synthetic plan',
            speaker: 'unknown',
            evidence: [
              {
                segmentId,
                startOffset: 0,
                endOffset: quote.length,
                quote,
              },
            ],
          },
        ],
      },
      citations: [segmentId],
    }),
    toolCalls: [],
    finishReason: 'complete',
  } as const;
}

function extract(
  data: AiFeatureLocalData,
  provider: LanguageModelProvider,
  input: { transcript?: EncounterTranscript; signal?: AbortSignal } = {},
) {
  const diagnostics: unknown[] = [];
  const result = extractEncounterCandidates({
    transcript: input.transcript ?? transcript(),
    model: {
      provider,
      consent: { authorize: async () => 'authorized' },
      localData: async () => data,
      execution: {
        operationRunId: 'synthetic-review-run',
        providerId: provider.id,
        modelId: 'synthetic',
        recipient: 'on-device',
        remoteProcessing: false,
        allowedScope: scope,
        budget: EVIDENCE_WORKFLOW_BUDGET,
      },
    },
    isCurrent: async () => true,
    signal: input.signal ?? new AbortController().signal,
    onDiagnostic: value => diagnostics.push(value),
  });
  return { result, diagnostics };
}

function recapInput(text = selectedText): RecapInput {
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

function recapAnswer(quote: string, text = selectedText) {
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

function recap(
  data: AiFeatureLocalData,
  provider: LanguageModelProvider,
  input: { recap?: RecapInput; isCurrent?: () => Promise<boolean> } = {},
) {
  return extractTranscriptRecap({
    input: input.recap ?? recapInput(),
    provider,
    consent: { authorize: async () => 'authorized' },
    signal: new AbortController().signal,
    isCurrent: input.isCurrent ?? (async () => true),
    tools: prepare(data, 'recording-recap').tools,
    execution: {
      operationRunId: 'synthetic-recap-run',
      providerId: provider.id,
      modelId: 'synthetic',
      recipient: 'on-device',
      remoteProcessing: false,
      allowedScope: scope,
      budget: EVIDENCE_WORKFLOW_BUDGET,
    },
  });
}

describe('recording review steps use the shared tools (#3968)', () => {
  it('offers the builder list with the shared definitions, and no saves', () =>
    withRecordings(async data => {
      for (const feature of [
        'recording-candidates',
        'recording-recap',
      ] as const) {
        const { offer, tools } = prepare(data, feature);
        expect(tools.map(tool => tool.id)).toEqual(offer.offered);
        // Every offered ID is declared once, and the decision is the builder's.
        const declared = Object.values(conversationToolDeclarations);
        for (const tool of tools)
          expect(declared.filter(item => item.id === tool.id)).toHaveLength(1);
        const registry = new LocalEvidenceReferenceRegistry();
        const stock = [
          ...toolsFor(undefined, data, registry, 6, true, 'rag'),
          ...conversationGeneratedTools(data, registry, undefined).tools,
          createSelectedRecordingTranscriptTool(data, registry, {
            sourceId: chosen,
            isCurrent: () => true,
          }),
        ];
        // Same ID, description, input schema and parser as the shared tools.
        for (const tool of tools) {
          const shared = stock.find(item => item.id === tool.id)!;
          expect(tool.description).toBe(shared.description);
          expect(tool.inputSchema).toEqual(shared.inputSchema);
          expect(tool.parseInput({ query: 'x' })).toEqual(
            shared.parseInput({ query: 'x' }),
          );
        }
        expect(offer.offered).toContain(transcriptRead);
        expect(offer.offered).not.toContain(
          conversationToolDeclarations.memory.id,
        );
        // Not a finalized user request, and no search consent of its own.
        for (const save of declared.filter(item => item.kind === 'action'))
          expect(offer.excluded).toContainEqual(
            expect.objectContaining({
              id: save.id,
              reason: 'request-lacks-target',
            }),
          );
        for (const id of [
          conversationToolDeclarations.web.id,
          conversationToolDeclarations.literature.id,
          conversationToolDeclarations.memory.id,
        ])
          expect(offer.excluded).toContainEqual(
            expect.objectContaining({ id, reason: 'consent-absent' }),
          );
        // The request description alone gives the same offer.
        expect(
          offerConversationTools(
            describeRecordingReviewToolRequest({
              feature,
              toolCalling: true,
              onDevice: true,
              data,
              readConsent: offer.offered,
            }),
          ).offered,
        ).toEqual(offer.offered);
      }
    }));

  it('candidates: the model reads the transcript, continues and returns valid candidates', () =>
    withRecordings(async data => {
      const model = scripted((_request, index) =>
        index === 0 ? call(transcriptRead) : candidates('Synthetic'),
      );
      const { result } = extract(data, model.provider);
      await expect(result).resolves.toMatchObject([
        { kind: 'plan', speaker: 'unknown' },
      ]);
      expect(model.requests).toHaveLength(2);
      expect(model.requests[0]!.tools?.map(tool => tool.name)).toEqual(
        prepare(data).offer.offered,
      );
      expect(toolResult(model.requests[1]!)).toContain(selectedText);
      // The other recording is never read.
      expect(toolResult(model.requests[1]!)).not.toContain('foreign');
      expect(JSON.stringify(model.requests)).not.toContain(other);
    }));

  it('recap: the model reads the transcript, continues and returns a valid recap', () =>
    withRecordings(async data => {
      const model = scripted((_request, index) =>
        index === 0 ? call(transcriptRead) : recapAnswer('selected revision'),
      );
      const outcome = await recap(data, model.provider);
      expect(outcome).toMatchObject({
        status: 'result',
        value: { questions: [{ status: 'evidence_found' }] },
      });
      expect(model.requests).toHaveLength(2);
      expect(model.requests[0]!.tools?.map(tool => tool.name)).toEqual(
        prepare(data, 'recording-recap').offer.offered,
      );
      expect(toolResult(model.requests[1]!)).toContain(selectedText);
      // The model sees excerpt text only, not local or alias identifiers.
      expect(toolResult(model.requests[1]!)).not.toContain(chosen);
    }));

  it('rejects a candidate or recap answer supported only by a tool result', () =>
    withRecordings(async data => {
      // The step reviews a different transcript text than the stored one the
      // tool returns. A quote from the tool result is not in the transcript.
      const own = 'Different reviewed words here';
      const encounter = scripted((_request, index) =>
        index === 0 ? call(transcriptRead) : candidates('Synthetic'),
      );
      const { result, diagnostics } = extract(data, encounter.provider, {
        transcript: transcript(own),
      });
      await expect(result).rejects.toThrow('validated candidates');
      expect(toolResult(encounter.requests[1]!)).toContain(selectedText);
      expect(diagnostics).toEqual([
        { stage: 'extraction_result', category: 'workflow_invalid_output' },
      ]);

      const model = scripted((_request, index) =>
        index === 0
          ? call(transcriptRead)
          : recapAnswer('selected revision', selectedText),
      );
      await expect(
        recap(data, model.provider, { recap: recapInput(own) }),
      ).resolves.toEqual({ status: 'invalid_output' });
      expect(toolResult(model.requests[1]!)).toContain(selectedText);
    }));

  it('a read outside the step consent or scope returns its declined result and sends nothing more', () =>
    withRecordings(async data => {
      const reads = jest.spyOn(data, 'readCandidates');
      // Offered, but outside the bound recording: declined before any read.
      const records = conversationToolDeclarations.records.id;
      const encounter = scripted(() => call(records));
      const { result, diagnostics } = extract(data, encounter.provider);
      await expect(result).rejects.toThrow('validated candidates');
      expect(diagnostics).toEqual([
        { stage: 'extraction_result', category: 'workflow_consent_required' },
      ]);
      expect(encounter.requests).toHaveLength(1);
      const model = scripted(() => call(records));
      await expect(recap(data, model.provider)).resolves.toEqual({
        status: 'consent_required',
      });
      expect(model.requests).toHaveLength(1);
      expect(reads).not.toHaveBeenCalled();

      // Not covered by the step's consent: never offered, and a call to it
      // ends the step without another request.
      const memory = conversationToolDeclarations.memory.id;
      const uncovered = scripted(() => call(memory));
      await expect(recap(data, uncovered.provider)).resolves.toEqual({
        status: 'invalid_output',
      });
      expect(uncovered.requests).toHaveLength(1);

      // The transcript read bound to another recording than the step's scope.
      const foreign = prepare(data, 'recording-recap', other).tools.find(
        tool => tool.id === transcriptRead,
      )!;
      await expect(
        foreign.search({
          operationRunId: 'synthetic',
          operationKey: 'synthetic',
          input: { query: 'selected' },
          allowedScope: scope,
          resultLimit: 6,
          maxPayloadBytes: 65536,
          signal: new AbortController().signal,
        }),
      ).resolves.toEqual({ status: 'consent_required' });
      expect(reads).not.toHaveBeenCalled();
    }));

  it('a save tool is not offered: calling one saves nothing', () =>
    withRecordings(async data => {
      const save = jest.fn();
      data = { ...data, saveConversationHistory: save };
      const model = scripted(() =>
        call(conversationToolDeclarations.statedMemory.id),
      );
      await expect(recap(data, model.provider)).resolves.toEqual({
        status: 'invalid_output',
      });
      expect(model.requests).toHaveLength(1);
      expect(save).not.toHaveBeenCalled();
    }));

  it('cancelling or changing the transcript during a tool call ends without a result', () =>
    withRecordings(async (data, correct) => {
      // Correct the stored transcript while the read runs.
      const readCandidates = data.readCandidates.bind(data);
      let changed = false;
      const changing: AiFeatureLocalData = {
        ...data,
        async readCandidates(...args: Parameters<typeof readCandidates>) {
          const value = await readCandidates(...args);
          await correct();
          changed = true;
          return value;
        },
      };
      const model = scripted((_request, index) =>
        index === 0 ? call(transcriptRead) : recapAnswer('selected revision'),
      );
      await expect(
        recap(changing, model.provider, { isCurrent: async () => !changed }),
      ).resolves.toEqual({ status: 'stale_source' });
      expect(model.requests).toHaveLength(1);

      const controller = new AbortController();
      const cancelling: AiFeatureLocalData = {
        ...data,
        async readCandidates(...args: Parameters<typeof readCandidates>) {
          controller.abort();
          return readCandidates(...args);
        },
      };
      const encounter = scripted((_request, index) =>
        index === 0 ? call(transcriptRead) : candidates('Synthetic'),
      );
      await expect(
        extract(cancelling, encounter.provider, { signal: controller.signal })
          .result,
      ).rejects.toThrow('validated candidates');
      expect(encounter.requests).toHaveLength(1);
    }));
});
