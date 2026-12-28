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
  toolResult,
  transcriptRead,
} from '../testSupport/recordingReviewFixtures';
import {
  recap,
  recapAnswer,
} from '../testSupport/recordingReviewRecapFixtures';

describe('recording review reads stay within the step consent', () => {
  it('a transcript read bound to another recording is declined before it reads', () =>
    withRecordings(async data => {
      const reads = jest.spyOn(data, 'readCandidates');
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

  it('a save or another read runs nothing, and the recap goes on', () =>
    withRecordings(async data => {
      const saveConversationHistory = jest.fn();
      const readCandidates = jest.fn();
      const loadMemoryRecords = jest.fn();
      const guarded = {
        ...data,
        saveConversationHistory,
        readCandidates,
        loadMemoryRecords,
      };
      const { statedMemory, records, memory } = conversationToolDeclarations;
      for (const { id } of [statedMemory, records, memory]) {
        const model = scripted((_request, index) =>
          index === 0 ? call(id) : recapAnswer('selected revision'),
        );
        await expect(recap(guarded, model.provider)).resolves.toMatchObject({
          status: 'result',
        });
        expect(model.requests).toHaveLength(2);
        expect(toolResult(model.requests[1]!)).toContain(
          id === statedMemory.id ? 'nothing_to_act_on' : 'outside_consent',
        );
      }
      for (const handler of [
        saveConversationHistory,
        readCandidates,
        loadMemoryRecords,
      ])
        expect(handler).not.toHaveBeenCalled();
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
