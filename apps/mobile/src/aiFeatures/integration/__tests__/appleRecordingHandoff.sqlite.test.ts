import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import type { AppleModelAvailability } from '@orot/provider-apple';
import type { LanguageModelResponse } from '@orot/model-runtime';
import { guardSelectedRecordingProvider } from '../selectedRecordingProvider';
import type { SqlDatabase } from '@orot/storage';
import { loadRecentSourceMaterial } from '../../../routes/recentSourceReader';
import { pinRecordingTranscript } from '../../../ragConversation/recordingTranscriptPin';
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
  ['generate', 'removed', 'on-device'],
  ['stream', 'removed', 'private-cloud-compute'],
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
        const row = (await loadRecentSourceMaterial()).find(
          item => item.id === chosen,
        )!;
        const picked = await pinRecordingTranscript(row);
        if (!picked) throw new Error('The recording cannot be picked.');
        let nativeProtected = true;
        const nativeGenerate = jest.fn(async () => response);
        const nativeStream = jest.fn();
        const apple = new AppleFoundationModelsProvider(
          {
            getAvailability: () => wait,
            generate: nativeGenerate,
            async *stream() {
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
          picked.current,
        );
        const iterator =
          mode === 'stream'
            ? guarded.stream!(request)[Symbol.asyncIterator]()
            : undefined;
        const pending = iterator
          ? iterator.next().then(value => value.value)
          : guarded.generate(request);
        if (state === 'corrected') await correct();
        if (state === 'protected-lock') nativeProtected = false;
        if (state === 'removed') picked.retire();
        const sent = state === 'valid' || state === 'corrected';
        release({ status: 'available' });
        await expect(pending).resolves.toMatchObject({ ok: sent });
        await iterator?.return?.();
        expect(
          mode === 'generate' ? nativeGenerate : nativeStream,
        ).toHaveBeenCalledTimes(sent ? 1 : 0);
        expect(protectedSample).toHaveBeenCalledTimes(1);
      },
      false,
      true,
    ),
);
