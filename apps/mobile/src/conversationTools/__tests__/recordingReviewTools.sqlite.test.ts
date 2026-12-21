import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { conversationGeneratedTools } from '../../aiFeatures/integration/conversationGeneratedTools';
import { toolsFor } from '../../aiFeatures/integration/featureServiceExecution';
import {
  chosen,
  other,
  withRecordings,
} from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import { conversationToolDeclarations } from '../conversationToolDeclarations';
import { offerConversationTools } from '../conversationToolOffer';
import { describeRecordingReviewToolRequest } from '../recordingReviewTools';
import { createSelectedRecordingTranscriptTool } from '../selectedRecordingTranscriptTool';
import {
  call,
  candidates,
  extract,
  prepare,
  scripted,
  selectedText,
  toolResult,
  transcript,
  transcriptRead,
} from '../testSupport/recordingReviewFixtures';
import {
  recap,
  recapAnswer,
  recapInput,
} from '../testSupport/recordingReviewRecapFixtures';

describe('recording review steps use the shared tools', () => {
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
});
