// What a possibility answer says about a source that it could not use. Synthetic data only.
import '../../../../test-support/mocks/memoryDatabase';
import {
  providerFailure,
  providerSuccess,
  type ProviderError,
  type PublicWebSearch,
} from '@orot/model-runtime';
import { searchPublicWeb } from '../../../../../../packages/provider-openai/src/public-web-search';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import { publicWebSources } from '../../../externalMedicalEvidence/publicWebSources';
import { t } from '../../../i18n';
import { parseCitedSearch } from '../../../providers/apiKey/anthropicSearch';
import { publicSearchNotice } from '../defaultPublicSearch';
import { memoryRecord } from '../testSupport/featureServiceFixtures';
import {
  possibilityServiceFixture,
  typedPossibilityEntry,
  unreadableMemory,
  type PossibilityApp,
} from '../testSupport/possibilityServiceFixture';

const failed = (code: ProviderError['code']) =>
  providerFailure({ code, message: 'synthetic', retryable: false });
const literature = t('ragConversation.unreadSource.externalMedical');
const excluded = t('ragConversation.unreadSource.memoryPartlyExcluded');
const count = (text: string, part: string) => text.split(part).length - 1;

/** Runs one question and reads its answer back as an app that was reopened. */
function answered(
  options: Parameters<typeof possibilityServiceFixture>[1],
  prepare: (app: PossibilityApp) => void,
  check: (saved: string, app: PossibilityApp) => void,
) {
  return withMigratedDatabase(async ({ database }) => {
    const world = await possibilityServiceFixture(database, options);
    await world.start();
    const app = world.app();
    prepare(app);
    const outcome = await app.send();
    expect(outcome.status).toBe('answer');
    expect(app.saves).toEqual(['saved']);
    const saved = (await world.reopened())!;
    expect(saved).toBe(outcome.status === 'answer' && outcome.answer);
    check(saved, app);
  });
}

test.each([
  'internal_error',
  'malformed_response',
  'provider_unavailable',
] as const)('a first web search that ends with %s is named once', code =>
  answered(
    {},
    app => app.search.mockResolvedValue(failed(code)),
    (saved, app) => {
      expect(app.search).toHaveBeenCalledTimes(1);
      expect(count(saved, publicSearchNotice('unavailable'))).toBe(1);
      expect(saved).not.toContain(literature);
    },
  ),
);

test('a later web search that fails is named once and not as literature', () =>
  answered(
    {},
    app => {
      const answer = app.generate.getMockImplementation()!;
      let asked = false;
      app.search
        .mockResolvedValueOnce(
          providerSuccess({
            text: 'Synthetic cited web explanation.',
            callCount: 1,
            citations: [{ title: 'Synthetic', url: 'https://example.org/1' }],
          }),
        )
        .mockResolvedValue(failed('internal_error'));
      app.generate.mockImplementation(async request => {
        if (asked) return answer(request);
        asked = true;
        return providerSuccess({
          text: '',
          finishReason: 'tool_calls' as const,
          toolCalls: [
            {
              id: 'second-search',
              name: conversationToolIds.web,
              arguments: { topics: ['sleep'] },
            },
          ],
        });
      });
    },
    (saved, app) => {
      expect(app.search).toHaveBeenCalledTimes(2);
      expect(count(saved, publicSearchNotice('unavailable'))).toBe(1);
      expect(saved).not.toContain(literature);
    },
  ));

test('memories left out as unsafe are stated to the model and in the answer', () =>
  answered(
    { records: [memoryRecord(1), unreadableMemory()] },
    () => {},
    (saved, app) => {
      expect(count(saved, excluded)).toBe(1);
      expect(JSON.stringify(app.generate.mock.calls.at(-1))).toContain(
        excluded,
      );
    },
  ));

test('nothing is stated as left out when every memory was read', () =>
  answered(
    {},
    () => {},
    (saved, app) => {
      expect(saved).not.toContain(excluded);
      expect(JSON.stringify(app.generate.mock.calls)).not.toContain(excluded);
    },
  ));

const pages = (total: number) =>
  Array.from({ length: total }, (_, index) => ({
    title: `Synthetic page ${index}`,
    url: `https://example.org/${index}`,
  }));
type Links = ReturnType<typeof pages>;
const adapters: Record<string, (links: Links) => PublicWebSearch> = {
  'ChatGPT account': links => (request, options) => {
    let listener: (event: object) => void = () => {};
    const bridge = {
      cancelResponse: () => {},
      subscribe(next: typeof listener) {
        listener = next;
        return () => {};
      },
      async startPublicWebSearch(requestId: string) {
        queueMicrotask(() =>
          listener({
            type: 'completed',
            requestId,
            text: 'Synthetic cited text',
            webSearch: { callCount: 1, citations: links },
          }),
        );
      },
    };
    return searchPublicWeb(
      {
        bridge,
        issuedClientID: 'synthetic',
        model: { slug: 'synthetic' },
      } as never,
      'synthetic-request',
      request.query,
      options?.signal,
    );
  },
  'Anthropic API': links => async () =>
    parseCitedSearch({
      type: 'message',
      stop_reason: 'end_turn',
      usage: { server_tool_use: { web_search_requests: 1 } },
      content: [
        { type: 'web_search_tool_result', content: [] },
        {
          type: 'text',
          text: 'Synthetic cited text',
          citations: links.map(link => ({
            type: 'web_search_result_location',
            ...link,
          })),
        },
      ],
    }),
};

describe.each(Object.keys(adapters))('web sources from the %s', name => {
  test.each([8, 9, 40])(
    'an answer keeps all %s pages, each of them once',
    total =>
      withMigratedDatabase(async ({ database }) => {
        const world = await possibilityServiceFixture(database);
        await world.start();
        const app = world.app();
        const links = pages(total);
        app.search.mockImplementation(
          adapters[name]!([...links, links[0]!, links[total - 1]!]),
        );
        const outcome = await app.send();
        if (outcome.status !== 'answer') throw new Error(outcome.status);
        const web = outcome.citations.find(
          citation => citation.sourceKind === 'external_medical',
        )!;
        expect(publicWebSources(web)).toEqual(links);
        expect(app.saves).toEqual(['saved']);
        expect(await world.reopened()).toBe(outcome.answer);
      }),
  );
});

const web = '인터넷에서 검색해서 가능한 질환을 알려 주세요.';
const papers = '관련 논문을 찾아서 가능한 질환을 설명해 주세요.';
test.each([
  ['web', 'shortcut', web, {}],
  ['web', 'typed', web, { entry: typedPossibilityEntry }],
  ['literature', 'shortcut', papers, {}],
  ['literature', 'typed', papers, { entry: typedPossibilityEntry }],
])(
  'a request for %s (%s) is never quietly answered from personal records',
  (_source, _entry, question, entry) =>
    withMigratedDatabase(async ({ database }) => {
      const world = await possibilityServiceFixture(database, {
        question,
        ...entry,
      });
      await world.start();
      const app = world.app();
      app.search.mockResolvedValue(failed('internal_error'));
      expect(await app.send()).toMatchObject({
        status: 'failure',
        kind: 'unavailable',
      });
      expect(app.search).toHaveBeenCalledTimes(1);
      // Only the opening and its review ran; no model went on without the source.
      expect(app.generate).toHaveBeenCalledTimes(2);
      expect(app.saves).toEqual([]);
      expect(await world.reopened()).toBeFalsy();
    }),
);
