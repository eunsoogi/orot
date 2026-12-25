import { AppState, ActionSheetIOS } from 'react-native';
import { fireEvent, screen } from '@testing-library/react-native';
import { installNativeModule } from '../../../test-support/installNativeModule';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { streamApiKeyResponse } from '../../providers/apiKey/apiKeyStreamResponse';
import { reviewCopy } from '../strings';
import {
  syntheticResponsesEpoch,
  responsesPair,
  withResponsesRecordingGrant,
  type ResponsesRecordingGrantMode,
} from '../testSupport/ownedResponsesRecordingGrantFixture';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { openAiCatalogRefreshFixture } from '../../voiceSettings/testSupport/openAiCatalogRefreshFixture';

jest.mock('../../providers/apiKey/apiKeyStreamResponse', () => ({
  streamApiKeyResponse: jest.fn(),
}));
const selectedModelId = responsesPair.modelId;

const scenarios = [
  [9, 'exact grant'],
  [65, 'exact grant'],
  [9, 'no grant'],
  [9, 'other recipient'],
  [9, 'other model'],
  [9, 'other account epoch'],
  [9, 'retired before start'],
  [9, 'revoked during first page'],
] as const satisfies readonly (readonly [
  9 | 65,
  ResponsesRecordingGrantMode,
])[];

afterEach(() => {
  jest.restoreAllMocks();
  jest.mocked(streamApiKeyResponse).mockReset();
});

test.each(scenarios)(
  'Responses %i-segment saved detail: %s',
  async (count, mode) => {
    const previousState = AppState.currentState;
    const previousCrypto = Object.getOwnPropertyDescriptor(
      globalThis,
      'crypto',
    );
    const denyNative = jest.fn(() => {
      throw new Error('Synthetic tests never call native transport.');
    });
    const restoreNative = installNativeModule('HttpEventStreamModule', {
      start: denyNative,
      cancel: denyNative,
    });
    const denyFetch = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Synthetic tests never call the network.'));
    AppState.currentState = 'active';
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: {
        getRandomValues: (bytes: Uint8Array) =>
          require('node:crypto').randomFillSync(bytes),
      },
    });
    jest
      .mocked(voiceSettingsStore.accountStatus)
      .mockResolvedValue({ connected: true, revision: 7 });
    jest
      .mocked(voiceSettingsStore.accountRevisionMatches)
      .mockImplementation(revision => revision === 7);
    const catalogList = openAiCatalogRefreshFixture(voiceSettingsStore, {
      revision: 7,
      ids: [selectedModelId],
    });
    jest
      .mocked(voiceSettingsStore.consentAccountEpoch)
      .mockImplementation(async initialize => {
        expect(initialize).toBe(false);
        return syntheticResponsesEpoch;
      });
    jest
      .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
      .mockImplementation((options, select) => {
        const index = options.options.indexOf(reviewCopy.start);
        expect(index).toBeGreaterThanOrEqual(0);
        expect(options.disabledButtonIndices).not.toContain(index);
        select(index);
      });
    try {
      await withResponsesRecordingGrant(
        count,
        mode,
        async ({ ordered, authority, readGrant }) => {
          const terminal = ordered.at(-1)!;
          const pages: string[][] = [];
          jest.mocked(streamApiKeyResponse).mockImplementation(
            options =>
              async function* (request: LanguageModelRequest) {
                expect(options.modelId).toBe(selectedModelId);
                const rawMessage = request.messages.find(
                  message => message.role === 'user',
                );
                if (
                  rawMessage?.role !== 'user' ||
                  typeof rawMessage.content !== 'string'
                )
                  throw new Error('Exact transcript page missing.');
                const parsed = JSON.parse(rawMessage.content) as {
                  segments: { id: string }[];
                };
                const ids = parsed.segments.map(row => row.id);
                expect(ids).toEqual(
                  ordered
                    .slice(pages.length * 8, (pages.length + 1) * 8)
                    .map(row => row.id),
                );
                pages.push(ids);
                if (mode === 'revoked during first page')
                  await authority.revoke();
                const final = ids.includes(terminal.id);
                yield providerSuccess({
                  type: 'completed' as const,
                  response: {
                    text: JSON.stringify({
                      type: 'result',
                      value: {
                        candidates: final
                          ? [
                              {
                                kind: 'plan',
                                speaker: 'unknown',
                                text: terminal.text,
                                evidence: [
                                  {
                                    segmentId: terminal.id,
                                    startOffset: 0,
                                    endOffset: terminal.text.length,
                                    quote: terminal.text,
                                  },
                                ],
                              },
                            ]
                          : [],
                      },
                      citations: final ? [terminal.id] : [],
                    }),
                    toolCalls: [],
                    finishReason: 'complete' as const,
                  },
                });
              },
          );

          await fireEvent.press(
            await screen.findByTestId('recording-analysis-menu'),
          );
          if (mode === 'exact grant') {
            expect(await screen.findByTestId('encounter-save')).toBeTruthy();
            expect(pages.map(page => page.length)).toEqual(
              count === 9 ? [8, 1] : [8, 8, 8, 8, 8, 8, 8, 8, 1],
            );
            expect(readGrant).toHaveBeenCalledTimes(pages.length);
          } else if (
            mode === 'retired before start' ||
            mode === 'revoked during first page'
          ) {
            expect(
              await screen.findByText(reviewCopy['consent-denied']),
            ).toBeTruthy();
            expect(pages.length).toBe(mode === 'retired before start' ? 0 : 1);
            expect(screen.queryByTestId('encounter-save')).toBeNull();
            expect(readGrant).toHaveBeenCalledTimes(pages.length);
          } else {
            expect(
              await screen.findByText(reviewCopy['consent-denied']),
            ).toBeTruthy();
            expect(pages).toEqual([]);
            expect(readGrant).toHaveBeenCalledTimes(1);
            expect(screen.queryByTestId('encounter-save')).toBeNull();
          }
        },
      );
      expect(denyNative).not.toHaveBeenCalled();
      expect(denyFetch).not.toHaveBeenCalled();
      expect(catalogList).not.toHaveBeenCalled();
      expect(voiceSettingsStore.responsesCredentials).not.toHaveBeenCalled();
    } finally {
      restoreNative();
      AppState.currentState = previousState;
      if (previousCrypto)
        Object.defineProperty(globalThis, 'crypto', previousCrypto);
      else Reflect.deleteProperty(globalThis, 'crypto');
    }
  },
);
