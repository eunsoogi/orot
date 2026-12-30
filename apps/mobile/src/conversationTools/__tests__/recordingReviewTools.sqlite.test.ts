import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import {
  chosen,
  other,
  withRecordings,
} from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import type { LanguageModelResponse } from '@orot/model-runtime';
import { conversationToolDeclarations } from '../conversationToolDeclarations';
import { createSelectedRecordingTranscriptTool } from '../selectedRecordingTranscriptTool';
import {
  call,
  candidates,
  extract,
  listed,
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
  it('lists every shared tool; only the bound transcript can run', () =>
    withRecordings(async data => {
      const declared = Object.values(conversationToolDeclarations);
      for (const feature of [
        'recording-candidates',
        'recording-recap',
      ] as const) {
        const { offer, tools, declaredResultTools } = prepare(data, feature);
        const names = [...tools, ...declaredResultTools].map(({ id }) => id);
        expect([...names].sort()).toEqual([...offer.offered].sort());
        // A written answer carries the changes. Otherwise only a missing search
        // consent of its own leaves a tool out.
        const left = offer.excluded.filter(
          ({ reason }) => reason !== 'answer-carries-it',
        );
        expect(offer.excluded.length - left.length).toBe(1);
        for (const { id, reason } of left)
          expect([id, reason]).toEqual([
            expect.stringMatching(/search$/u),
            'consent-absent',
          ]);
        // The transcript read keeps the shared description, input and parser.
        const registry = new LocalEvidenceReferenceRegistry();
        const shared = createSelectedRecordingTranscriptTool(data, registry, {
          sourceId: chosen,
          isCurrent: () => true,
        });
        expect(tools.map(({ id }) => id)).toEqual([transcriptRead]);
        expect(tools[0]!.description).toBe(shared.description);
        expect(tools[0]!.inputSchema).toEqual(shared.inputSchema);
        expect(tools[0]!.parseInput({ query: 'x' })).toEqual(
          shared.parseInput({ query: 'x' }),
        );
        // Another read is outside this step's consent; a save has no target.
        for (const { id, result } of declaredResultTools)
          expect([id, result.status]).toEqual([
            id,
            declared.find(tool => tool.id === id)!.kind === 'read'
              ? 'outside_consent'
              : 'nothing_to_act_on',
          ]);
      }
    }));

  it('a declared result ends neither step and reads nothing', () =>
    withRecordings(async data => {
      for (const id of [
        conversationToolDeclarations.memory.id,
        conversationToolDeclarations.answer.id,
      ]) {
        const encounter = scripted((_request, index) =>
          index === 0 ? call(id) : candidates('Synthetic'),
        );
        await expect(
          extract(data, encounter.provider).result,
        ).resolves.toHaveLength(1);
        const model = scripted((_request, index) =>
          index === 0 ? call(id) : recapAnswer('selected revision'),
        );
        await expect(recap(data, model.provider)).resolves.toMatchObject({
          status: 'result',
        });
        for (const { requests } of [encounter, model]) {
          expect(requests).toHaveLength(2);
          const answer = toolResult(requests[1]!);
          expect(answer).toMatch(/outside_consent|nothing_to_act_on/u);
          expect(answer).not.toContain(selectedText);
        }
      }
    }));

  it('a refused tool names the transcript read, and the model that calls it next gets it run', () =>
    withRecordings(async data => {
      const refusedFirst = (answer: LanguageModelResponse) =>
        scripted((request, index) => {
          if (index === 0) return call(conversationToolDeclarations.memory.id);
          if (index > 1) return answer;
          const { result } = request.messages.at(-1) as never as {
            result: { usableTools: string[] };
          };
          expect(result.usableTools).toEqual([transcriptRead]);
          return call(result.usableTools[0]!, 'selected', 'call-2');
        });
      const encounter = refusedFirst(candidates('Synthetic'));
      await expect(
        extract(data, encounter.provider).result,
      ).resolves.toHaveLength(1);
      const model = refusedFirst(recapAnswer('selected revision'));
      await expect(recap(data, model.provider)).resolves.toMatchObject({
        status: 'result',
      });
      for (const { requests } of [encounter, model]) {
        expect(requests).toHaveLength(3);
        expect(toolResult(requests[1]!)).not.toContain(selectedText);
        expect(toolResult(requests[2]!)).toContain(selectedText);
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
        listed(data),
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
        listed(data, 'recording-recap'),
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
