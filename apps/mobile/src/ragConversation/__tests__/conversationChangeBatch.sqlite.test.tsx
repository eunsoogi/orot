import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/memoryDatabase';
import { screen } from '@testing-library/react-native';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createApiKeyLanguageModelProvider } from '../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { textReply } from '../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { earlierConversationNote } from '../../storage/testSupport/earlierConversationNote';
import { tellInApp } from '../testSupport/tellInApp';

const diagnosis = '당뇨가 있어요';
const treatment = '당뇨약을 먹어요';
const asthma = '천식이 있어요';
const reply = '요청에 답하는 글입니다.';
const claude = 'anthropic-api';

describe.each([APPLE_PROVIDER_ID, claude])('%s', provider => {
  describe.each(['memory', 'record'] as const)('%s', item => {
    test.each([
      ['one name', [diagnosis, treatment], '', ['당뇨'], [treatment], 1],
      [
        'repeated name',
        [diagnosis, treatment],
        '',
        ['당뇨', '당뇨'],
        [treatment],
        1,
      ],
      [
        'two aliases',
        [diagnosis, treatment],
        '',
        ['당뇨', diagnosis],
        [treatment],
        1,
      ],
      [
        'exact first',
        [diagnosis, treatment],
        '',
        [diagnosis, treatment],
        [treatment],
        1,
      ],
      [
        'exact last',
        [diagnosis, treatment],
        '',
        [treatment, diagnosis],
        [treatment],
        1,
      ],
      [
        'excluded',
        [diagnosis, asthma],
        '천식 말고 ',
        [asthma],
        [asthma, diagnosis],
        0,
      ],
      [
        'exclusion honoured',
        [diagnosis, asthma],
        '천식 말고 ',
        [diagnosis],
        [asthma],
        1,
      ],
      [
        'both sides',
        [diagnosis, asthma],
        '천식 말고 ',
        [diagnosis, asthma],
        [asthma],
        1,
      ],
    ] as const)(
      '%s',
      async (scenario, seed, prefix, targets, remaining, deleted) => {
        const wire = jest.fn(async (text: string) => ({
          status: 200,
          json: textReply(claude, text),
        }));
        const f = await tellInApp(provider, {
          model: {
            reply,
            changes: targets.map(target => ({
              item,
              action: 'forget',
              target,
              from: '',
              text: '',
            })),
            ...(provider === claude && {
              receiveResponse: (request, text) =>
                createApiKeyLanguageModelProvider({
                  descriptor: apiKeyProviderDescriptor(claude)!,
                  modelId: apple.modelId,
                  modelDisplayName: 'Synthetic Claude',
                  catalogModel: {
                    id: apple.modelId,
                    displayName: 'Synthetic Claude',
                    reportOutputMaximum: 8192,
                  },
                  requestKey: async () => 'synthetic-key',
                  credentialCurrent: () => true,
                  transport: () => wire(text),
                }).generate(request),
            }),
          },
        });
        try {
          for (const [index, text] of seed.entries())
            await earlierConversationNote(f.database, {
              requestId: `earlier-${index}`,
              sessionId: 'elsewhere',
              text,
              kind: item === 'record' ? 'record' : 'remembered',
            });
          await f.tell(
            `${prefix}당뇨 ${item === 'record' ? '기록' : '기억'} 지워 줘.`,
          );
          expect(await screen.findByText(reply, { exact: false })).toBeTruthy();
          expect((await f.savedNotes()).sort()).toEqual([...remaining].sort());
          expect(
            f.lines().filter(line => line.includes('삭제했어요')),
          ).toHaveLength(deleted);
          if (scenario === 'repeated name' || scenario === 'two aliases')
            expect(f.lines()).toHaveLength(1);
          expect(f.alert).not.toHaveBeenCalled();
          if (provider === claude)
            expect(
              wire.mock.calls.some(([text]) => text.includes('"changes"')),
            ).toBe(true);
        } finally {
          await f.close();
        }
      },
    );
  });
});
