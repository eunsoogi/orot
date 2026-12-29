import { providerSuccess } from '@orot/model-runtime';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { runRagConversationTurn } from '../service';
import type { SqlDatabase } from '@orot/storage';
import {
  chosen,
  withRecordings,
} from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import { loadRecentSourceMaterial } from '../../routes/recentSourceReader';
import { pinRecordingTranscript } from '../recordingTranscriptPin';

let mockOwner: SqlDatabase | undefined;
let mockUnlocked = true;
jest.mock('../../routes/recentSourceStorage', () => ({
  loadRecentSourceStorage: async () => ({
    openLocalAgentMemoryDatabase: async () => mockOwner,
    isCurrentLocalAgentMemoryDatabase: (owner: SqlDatabase) =>
      owner === mockOwner,
  }),
}));
jest.mock('../conversationExecutionNative', () =>
  require('../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => async () => mockUnlocked,
  ),
);

it.each([
  'correction',
  'deletion',
  'restore',
  'lock',
  'replacement',
  'missing',
  'retired',
])('holds only the explicitly chosen current protected transcript: %s', state =>
  withRecordings(
    async (_data, correct, _storage, database) => {
      mockOwner = database;
      mockUnlocked = true;
      const row = (await loadRecentSourceMaterial()).find(
        item => item.id === chosen,
      )!;
      expect(row).toBeDefined();
      expect(await pinRecordingTranscript({ ...row })).toBeUndefined();
      const pin = await pinRecordingTranscript(row);
      if (state === 'missing') {
        expect(pin).toBeUndefined();
        return;
      }
      expect(pin?.current()).toBe(true);
      const witness = await pin?.hold();
      expect(witness?.current()).toBe(true);
      witness?.dispose();
      if (state === 'correction') await correct();
      if (state === 'restore') {
        await database.execute(
          'CREATE TEMP TABLE source_copy AS SELECT * FROM source_records WHERE id=?',
          [chosen],
        );
        await database.execute('DELETE FROM source_records WHERE id=?', [
          chosen,
        ]);
        await expect(
          database.execute(
            'INSERT INTO source_records SELECT * FROM source_copy',
          ),
        ).rejects.toThrow('A deleted source cannot be reimported');
      }
      if (state === 'deletion')
        await database.execute('DELETE FROM source_records WHERE id=?', [
          chosen,
        ]);
      if (state === 'lock') mockUnlocked = false;
      if (state === 'replacement') mockOwner = undefined;
      if (state === 'retired') pin?.retire();
      expect(await pin?.hold()).toBeUndefined();
      mockOwner = database;
      mockUnlocked = true;
      // A lock refuses one hold; every other state ends the choice for good.
      expect(pin?.current()).toBe(state === 'lock');
      const next = await pin?.hold();
      expect(next?.current() ?? false).toBe(state === 'lock');
      next?.dispose();
    },
    state === 'missing',
    true,
  ),
);

it.each([
  'current',
  'changed-during-consent',
  'no-revocation',
  'denied',
  'revoked',
  'model-changed',
])('guards the first actual selected-turn provider call: %s', state =>
  withRecordings(
    async (data, correct, _storage, database) => {
      mockOwner = database;
      mockUnlocked = true;
      const fake = publicEvidenceFixture();
      const externalSearch = jest.fn();
      const recipients: string[] = [];
      const generate = jest.fn(async () =>
        providerSuccess({
          text: 'Synthetic answer',
          toolCalls: [],
          finishReason: 'complete' as const,
        }),
      );
      const row = (await loadRecentSourceMaterial()).find(
        item => item.id === chosen,
      )!;
      const pin = await pinRecordingTranscript(row);
      expect(pin?.current()).toBe(true);
      const controller = new AbortController();
      const send = createRagConversationService({
        consent:
          state === 'no-revocation'
            ? fake.consent
            : {
                authorize: async request => {
                  recipients.push(request.recipient);
                  if (state === 'denied') return 'renewal_required' as const;
                  if (state === 'changed-during-consent') await correct();
                  return 'authorized' as const;
                },
                isAuthorizationCurrent: () => state !== 'revoked',
                subscribeAuthorizationInvalidation: () => () => {},
              },
        queryConsent: { authorize: async () => 'authorized' },
        externalEvidence: { search: externalSearch },
        loadLocalData: async () => data,
        selectedAi: async () => ({
          ...fake.selected,
          provider: {
            ...fake.selected.provider,
            generate,
            capabilities: {
              ...fake.selected.provider.capabilities,
              toolCalling: true,
              streaming: false,
              structuredOutput: false,
            },
          },
        }),
        registry: new LocalEvidenceReferenceRegistry(),
        ragRunner: runRagConversationTurn,
      });
      expect(generate).not.toHaveBeenCalled();
      await send('What did the chosen recording say?', [], controller.signal, {
        expectedConversationModel: {
          providerId: fake.selected.provider.id,
          modelId: fake.selected.modelId,
          isCurrent: () => true,
          isDurablyCurrent: async () => state !== 'model-changed',
        },
        selectedRecordingTranscript: {
          sourceId: chosen,
          signal: controller.signal,
          isCurrent: pin!.current,
          holdRevision: pin!.hold,
        },
      });
      if (state === 'current' || state === 'denied')
        expect(recipients[0]).toBe(fake.selected.recipient);
      if (state === 'current') expect(generate).toHaveBeenCalled();
      else expect(generate).not.toHaveBeenCalled();
      if (state === 'changed-during-consent')
        expect(pin?.current()).toBe(false);
      expect(externalSearch).not.toHaveBeenCalled();
      expect(fake.search).not.toHaveBeenCalled();
    },
    false,
    true,
  ),
);
