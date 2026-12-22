import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import {
  other,
  withRecordings,
} from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import { conversationToolDeclarations } from '../conversationToolDeclarations';
import {
  call,
  candidates,
  extract,
  prepare,
  scope,
  scripted,
  transcriptRead,
} from '../testSupport/recordingReviewFixtures';
import {
  recap,
  recapAnswer,
} from '../testSupport/recordingReviewRecapFixtures';

describe('recording review reads stay within the step consent', () => {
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
