import '../testSupport/remoteConversationKeychain';
import type { SqlDatabase } from '@orot/storage';
import { createRagConversationService } from '../ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { selectedFileTurn } from '../testSupport/selectedFileTurnFixture';
import {
  withRecordings,
  chosen,
} from '../testSupport/selectedRecordingSqliteFixture';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { bindSelectedModelOutputMaximum } from '../../../providers/apiKey/selectedModelMetadataAdapter';
import {
  syntheticAnthropicModel,
  syntheticApiHttp,
  syntheticAnthropicKey,
} from '../../../providers/apiKey/testSupport/syntheticApiHttp';

let mockDatabase: SqlDatabase | undefined;
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').ownedRecordDatabaseMock(
    () => mockDatabase,
  ),
);
jest.mock('../../../ragConversation/conversationExecutionNative', () =>
  require('../../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => async () => true,
  ),
);

const modelId = 'claude-synthetic';
const vendor = apiKeyProviderDescriptor('anthropic-api')!;
const endpoint = 'https://api.anthropic.com/v1/models/' + modelId;

async function legacyOwner(
  hold?: (signal: AbortSignal | undefined) => Promise<void>,
) {
  const store = apiKeyCredentialStore(vendor);
  await store.saveKey(syntheticAnthropicKey);
  const credential = await store.consentCredential();
  if (!credential) throw new Error('Expected selected credential');
  const http = syntheticApiHttp({
    status: 200,
    json: syntheticAnthropicModel(modelId, { max_tokens: 23456 }),
  });
  const transport = async (...args: Parameters<typeof http.transport>) => {
    const result = await http.transport(...args);
    await hold?.(args[1]);
    return result;
  };
  return {
    http,
    store,
    hooks: {
      missingDeclaredOutputMaximum: true,
      metadataOwner: {
        requestKey: () => store.requestKey(credential.epoch),
        credentialCurrent: credential.isCurrent,
        resolveDeclaredOutputMaximum: bindSelectedModelOutputMaximum(
          vendor,
          store,
          credential,
          modelId,
          transport,
        ),
      },
    },
  };
}

test('actual permitted direct file with a legacy selected catalog lacking max still answers', () =>
  withRecordings(async (data, _correct, _storage, database) => {
    mockDatabase = database;
    const { http, hooks } = await legacyOwner();
    const turn = selectedFileTurn('cloud taking documents', data, hooks);
    try {
      await expect(turn.ask('txt')).resolves.toEqual({
        status: 'missing_settings_consent',
      });
      expect(http.requests).toEqual([]);
      expect(turn.requests).toEqual([]);
      turn.allow();
      await expect(turn.ask('txt')).resolves.toMatchObject({
        status: 'answer',
      });
      expect(turn.requests).toHaveLength(1);
      expect(JSON.parse(turn.requests[0]!)).toMatchObject({
        model: modelId,
        max_tokens: 23456,
      });
      expect(http.requests.map(r => [r.method, r.url, r.body])).toEqual([
        ['GET', endpoint, undefined],
      ]);
    } finally {
      turn.store.dispose();
    }
  }));

function askRecording(
  data: Parameters<typeof selectedFileTurn>[1],
  turn: ReturnType<typeof selectedFileTurn>,
  signal: AbortSignal,
) {
  const send = createRagConversationService({
    consent: {
      authorize: async () => 'authorized',
      isAuthorizationCurrent: () => true,
      subscribeAuthorizationInvalidation: () => () => {},
    },
    queryConsent: { authorize: async () => 'authorized' },
    externalEvidence: { search: jest.fn() },
    loadLocalData: async () => data,
    selectedAi: async () => turn.selected,
    registry: new LocalEvidenceReferenceRegistry(),
    ragRunner: runRagConversationTurn,
  });
  return send('What does the selected recording say?', [], signal, {
    inputOrigin: 'composer',
    selectedRecordingTranscript: {
      sourceId: chosen,
      signal,
      isCurrent: () => true,
    },
  });
}

test.each([true, false])(
  'actual captured-recording question answers with missing declared maximum: %s',
  missing =>
    withRecordings(
      async (data, _correct, _storage, database) => {
        mockDatabase = database;
        const { http, hooks } = await legacyOwner();
        const turn = selectedFileTurn('cloud taking documents', data, {
          ...hooks,
          missingDeclaredOutputMaximum: missing,
          reply: index =>
            index === 0
              ? {
                  id: 'read-chosen',
                  name: 'local-saved-recording-transcript',
                  arguments: { query: 'synthetic transcript' },
                }
              : JSON.stringify({
                  type: 'result',
                  value: {
                    answerKind: 'grounded',
                    answer: 'Synthetic transcript selected revision',
                  },
                  citations: ['e1'],
                }),
        });
        turn.allow();
        const signal = new AbortController().signal;
        try {
          const result = await askRecording(data, turn, signal);
          expect(turn.requests).toHaveLength(2);
          expect(turn.requests[1]).toContain(
            'Synthetic transcript selected revision',
          );
          expect(turn.requests[1]).not.toMatch(
            /transcript foreign|transcript outdated/u,
          );
          for (const body of turn.requests)
            expect(JSON.parse(body)).toMatchObject({
              model: modelId,
              max_tokens: 23456,
            });
          expect(http.requests.map(r => [r.method, r.url, r.body])).toEqual(
            missing ? [['GET', endpoint, undefined]] : [],
          );
          expect(result).toMatchObject({
            status: 'answer',
            answer:
              'Synthetic transcript selected revision\n\n원문 기록 당시의 내용을 바탕으로 한 답변이에요.',
          });
        } finally {
          turn.store.dispose();
        }
      },
      false,
      true,
    ),
);

test.each(
  (['Stop', 'credential ABA'] as const).flatMap(mode =>
    (['file', 'recording'] as const).map(source => [mode, source] as const),
  ),
)('%s during selected %s metadata prevents late dispatch', (mode, source) =>
  withRecordings(async (data, _correct, _storage, database) => {
    mockDatabase = database;
    const entered = Promise.withResolvers<AbortSignal | undefined>();
    const release = Promise.withResolvers<void>();
    const { http, store, hooks } = await legacyOwner(async signal => {
      entered.resolve(signal);
      await release.promise;
    });
    const controller = new AbortController();
    const turn = selectedFileTurn('cloud taking documents', data, {
      ...hooks,
      fileSignal: controller.signal,
    });
    turn.allow();
    try {
      const pending =
        source === 'file'
          ? turn.ask('txt')
          : askRecording(data, turn, controller.signal);
      const signal = await entered.promise;
      if (mode === 'Stop') {
        controller.abort();
        expect(signal?.aborted).toBe(true);
      } else {
        await store.saveKey(syntheticAnthropicKey + '-replacement');
        await store.saveKey(syntheticAnthropicKey);
      }
      release.resolve();
      const result = await pending;
      expect(result.status).not.toBe('answer');
      expect(turn.requests).toEqual([]);
      expect(http.requests.map(r => [r.method, r.url, r.body])).toEqual([
        ['GET', endpoint, undefined],
      ]);
    } finally {
      release.resolve();
      turn.store.dispose();
    }
  }),
);
