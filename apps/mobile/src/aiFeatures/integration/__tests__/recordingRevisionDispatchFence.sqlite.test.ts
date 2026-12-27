import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { guardSelectedRecordingProvider } from '../selectedRecordingProvider';
import type { SqlDatabase } from '@orot/storage';
import { holdPickedRecording } from '../../../ragConversation/testSupport/heldRecordingFixture';
import {
  chosen,
  withRecordings,
} from '../testSupport/selectedRecordingSqliteFixture';
import { publicEvidenceFixture } from '../testSupport/publicWebEvidenceTestSupport';

let mockOwner: SqlDatabase | undefined;
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').ownedRecordDatabaseMock(
    () => mockOwner,
  ),
);
jest.mock('../../../routes/recentSourceStorage', () => ({
  // Jest cannot run the shipped dynamic import.
  loadRecentSourceStorage: async () =>
    require('../../../storage/secureDatabase'),
}));
jest.mock('../../../ragConversation/conversationExecutionNative', () =>
  require('../../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => async () => true,
  ),
);

const later = '2090-01-03T00:10:00.000Z';
const request: LanguageModelRequest = {
  messages: [{ role: 'user', content: 'Synthetic request' }],
};

it.each([
  ['generate', 'valid'],
  ['generate', 'selected-edited'],
  ['generate', 'transcript-corrected'],
  ['generate', 'edit-queued'],
  ['generate', 'native-locked'],
  ['generate', 'payload-mismatch'],
  ['stream', 'valid'],
  ['stream', 'transcript-corrected'],
] as const)(
  '%s rejects stale dispatch or hands off once (%s)',
  (method, state) =>
    withRecordings(
      async (_data, correct, _storage, database) => {
        async function time(id: string, column: string, body: string) {
          await database.execute(
            "UPDATE source_records SET recorded_at=?, payload_json=json_set(payload_json,'$.recordedAt',?) WHERE id=?",
            [column, body, id],
          );
        }
        mockOwner = database;
        const picked = await holdPickedRecording(chosen);
        if (state === 'payload-mismatch')
          await time(chosen, picked.recordedAt, later);
        let queuedMutation: Promise<unknown> | undefined;
        const generate = jest.fn(async () => {
          expect(picked.held()).toBe(true);
          return providerSuccess({
            text: 'synthetic',
            finishReason: 'complete' as const,
            toolCalls: [],
          });
        });
        const streamStarted = jest.fn();
        const provider = {
          ...publicEvidenceFixture().selected.provider,
          generate,
          async *stream() {
            expect(picked.held()).toBe(true);
            streamStarted();
            yield providerSuccess({
              type: 'text_delta' as const,
              text: 'synthetic',
            });
          },
        };
        const nativeSample = jest.fn(async () => {
          expect(picked.held()).toBe(true);
          if (state === 'selected-edited') await time(chosen, later, later);
          if (state === 'transcript-corrected') await correct();
          if (state === 'edit-queued')
            queuedMutation = Promise.resolve().then(() =>
              time(chosen, later, later),
            );
          return state !== 'native-locked';
        });
        const guarded = guardSelectedRecordingProvider(
          provider,
          nativeSample,
          () => true,
          picked.hold,
        );
        if (method === 'generate') await guarded.generate(request);
        else {
          const iterator = guarded.stream!(request)[Symbol.asyncIterator]();
          await iterator.next();
          await iterator.return?.();
        }
        await queuedMutation;
        const actual = method === 'generate' ? generate : streamStarted;
        expect(actual).toHaveBeenCalledTimes(state === 'valid' ? 1 : 0);
        expect(picked.held()).toBe(false);
        expect(nativeSample).toHaveBeenCalledTimes(
          state === 'payload-mismatch' ? 0 : 1,
        );
      },
      false,
      true,
    ),
);
