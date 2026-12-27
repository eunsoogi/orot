import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import type { AppleModelAvailability } from '@orot/provider-apple';
import type { LanguageModelResponse } from '@orot/model-runtime';
import { guardSelectedRecordingProvider } from '../selectedRecordingProvider';
import type { SqlDatabase } from '@orot/storage';
import { holdPickedRecording } from '../../../ragConversation/testSupport/heldRecordingFixture';
import {
  chosen,
  withRecordings,
} from '../testSupport/selectedRecordingSqliteFixture';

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

const request = {
  messages: [{ role: 'user' as const, content: 'Synthetic question' }],
};
const response: LanguageModelResponse = {
  text: 'synthetic',
  toolCalls: [],
  finishReason: 'complete',
};

it.each([
  ['generate', 'valid', 'on-device'],
  ['generate', 'corrected', 'on-device'],
  ['generate', 'protected-lock', 'on-device'],
  ['stream', 'valid', 'on-device'],
  ['stream', 'corrected', 'on-device'],
  ['stream', 'protected-lock', 'on-device'],
  ['generate', 'valid', 'private-cloud-compute'],
  ['stream', 'corrected', 'private-cloud-compute'],
] as const)(
  'Apple %s checks after held availability before bridge (%s, %s)',
  (mode, state, route) =>
    withRecordings(
      async (_data, correct, _storage, database) => {
        let release!: (available: AppleModelAvailability) => void;
        const wait = new Promise<AppleModelAvailability>(resolve => {
          release = resolve;
        });
        mockOwner = database;
        const picked = await holdPickedRecording(chosen);
        let nativeProtected = true;
        const nativeGenerate = jest.fn(async () => {
          expect(picked.held()).toBe(true);
          return response;
        });
        const nativeStream = jest.fn();
        const apple = new AppleFoundationModelsProvider(
          {
            getAvailability: () => wait,
            generate: nativeGenerate,
            async *stream() {
              expect(picked.held()).toBe(true);
              nativeStream();
              yield { type: 'completed', response };
            },
            cancel: jest.fn(),
          },
          route,
        );
        const protectedSample = jest.fn(async () => nativeProtected);
        const guarded = guardSelectedRecordingProvider(
          apple,
          protectedSample,
          () => true,
          picked.hold,
        );
        const iterator =
          mode === 'stream'
            ? guarded.stream!(request)[Symbol.asyncIterator]()
            : undefined;
        const pending = iterator
          ? iterator.next().then(value => value.value)
          : guarded.generate(request);
        expect(picked.hold).not.toHaveBeenCalled();
        if (state === 'corrected') await correct();
        if (state === 'protected-lock') nativeProtected = false;
        release({ status: 'available' });
        await expect(pending).resolves.toMatchObject({ ok: state === 'valid' });
        await iterator?.return?.();
        expect(
          mode === 'generate' ? nativeGenerate : nativeStream,
        ).toHaveBeenCalledTimes(state === 'valid' ? 1 : 0);
        expect(picked.held()).toBe(false);
        expect(picked.hold).toHaveBeenCalledTimes(1);
        expect(protectedSample).toHaveBeenCalledTimes(
          state === 'corrected' ? 0 : 1,
        );
      },
      false,
      true,
    ),
);
