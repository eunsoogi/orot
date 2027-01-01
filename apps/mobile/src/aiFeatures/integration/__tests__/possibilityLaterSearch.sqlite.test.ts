// An answer keeps the web result that it already has when a later search ends without one. Synthetic data only.
import '../../../../test-support/mocks/memoryDatabase';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { publicWebSources } from '../../../externalMedicalEvidence/publicWebSources';
import { t } from '../../../i18n';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { conversationIntentRequests } from '../conversationIntent';
import { publicSearchNotice } from '../defaultPublicSearch';
import {
  askBeforeAnswer,
  citedWebSearch,
  failLaterWebSearch,
  failedWebSearch,
} from '../testSupport/laterWebSearch';
import { possibilityModelLocations as locations } from '../testSupport/possibilityModelLocations';
import {
  pauseWhen,
  possibilityServiceFixture,
  typedPossibilityEntry,
  type PossibilityApp,
} from '../testSupport/possibilityServiceFixture';
import { pairRows } from '../../../../test-support/pairRows';

type World = Awaited<ReturnType<typeof possibilityServiceFixture>>;
type Name = 'ChatGPT account' | 'Anthropic API';
const literature = t('ragConversation.unreadSource.externalMedical');
const count = (text: string, part: string) => text.split(part).length - 1;
const failures = {
  internal_error: () => failedWebSearch('internal_error'),
  malformed_response: () => failedWebSearch('malformed_response'),
  provider_unavailable: () => failedWebSearch('provider_unavailable'),
  rate_limited: () => failedWebSearch('rate_limited'),
  authentication_required: () => failedWebSearch('authentication_required'),
  offline: () => failedWebSearch('provider_unavailable', 'offline'),
};
type Failure = () => ReturnType<typeof failedWebSearch>;

/** Runs one question to its end; the last app is the one that answered. */
type Run = (
  world: World,
  name: Name,
  failure: Failure,
) => Promise<{
  outcome?: RagConversationOutcome;
  apps: PossibilityApp[];
}>;
const resume = async (first: PossibilityApp, last: PossibilityApp) => ({
  outcome: ((await last.resume()) as { outcome?: RagConversationOutcome })
    .outcome,
  apps: [first, last],
});
const runs: Record<string, Run> = {
  async 'without a restart'(world, name, failure) {
    const app = world.app('fresh', locations[name]);
    failLaterWebSearch(app, failure());
    app.search.mockResolvedValueOnce(citedWebSearch());
    return { outcome: await app.send(), apps: [app] };
  },
  async 'with a restart before the later search'(world, name, failure) {
    const first = world.app('fresh', locations[name]);
    first.search.mockResolvedValue(citedWebSearch());
    await pauseWhen(first, () => first.search.mock.calls.length > 0);
    const last = world.app('restarted', locations[name]);
    failLaterWebSearch(last, failure());
    return resume(first, last);
  },
  async 'with a restart after the later search'(world, name, failure) {
    const first = world.app('fresh', locations[name]);
    failLaterWebSearch(first, failure());
    first.search.mockResolvedValueOnce(citedWebSearch());
    await pauseWhen(first, () => first.search.mock.calls.length > 1);
    return resume(first, world.app('restarted', locations[name]));
  },
};

/** Reads the answer as an app that was opened again and checks what it cites. */
async function reopenedAnswer(
  database: Parameters<typeof createConversationArtifactStorage>[0],
  outcome: RagConversationOutcome | undefined,
  app: PossibilityApp,
) {
  if (outcome?.status !== 'answer') throw new Error(outcome?.status);
  expect(app.saves).toEqual(['saved']);
  const saved =
    await createConversationArtifactStorage(database).read('request');
  expect(saved?.answer).toBe(outcome.answer);
  for (const citations of [outcome.citations, saved?.citations])
    expect(citations?.flatMap(item => publicWebSources(item) ?? [])).toEqual([
      { title: 'Synthetic', url: 'https://example.org/1' },
    ]);
  return outcome.answer;
}

test.each(
  pairRows(Object.entries(failures), Object.entries(runs)).map(
    ([[code, failure], [when, run]]) => [code, when, failure, run] as const,
  ),
)(
  'a later web search that ends with %s leaves the same saved answer for every model, %s',
  async (_code, _when, failure, run) => {
    const answers: string[] = [];
    for (const name of ['ChatGPT account', 'Anthropic API'] as const)
      await withMigratedDatabase(async ({ database }) => {
        const world = await possibilityServiceFixture(database);
        await world.start();
        const { outcome, apps } = await run(world, name, failure);
        // The failed search is never sent again.
        expect(
          apps.reduce((sum, app) => sum + app.search.mock.calls.length, 0),
        ).toBe(2);
        answers.push(await reopenedAnswer(database, outcome, apps.at(-1)!));
      });
    expect(count(answers[0]!, publicSearchNotice('later_unavailable'))).toBe(1);
    expect(answers[0]).not.toContain(publicSearchNotice('unavailable'));
    expect(answers[0]).not.toContain(literature);
    expect(answers[1]).toBe(answers[0]);
  },
);

test.each([
  ['shortcut', conversationIntentRequests.possibilities, ['literature'], 0],
  [
    'shortcut whose later web search failed too',
    conversationIntentRequests.possibilities,
    ['literature', 'web'],
    1,
  ],
] as const)(
  'literature that cannot be read keeps the web result of the %s',
  (_name, question, tools, later) =>
    withMigratedDatabase(async ({ database }) => {
      const world = await possibilityServiceFixture(database, { question });
      await world.start();
      const app = world.app();
      const read = app.dependencies.externalEvidence.search as jest.Mock;
      read.mockResolvedValue({ status: 'unavailable' });
      app.search
        .mockResolvedValue(failedWebSearch('rate_limited'))
        .mockResolvedValueOnce(citedWebSearch());
      askBeforeAnswer(app, tools);
      const answer = await reopenedAnswer(database, await app.send(), app);
      expect(read).toHaveBeenCalledTimes(1);
      expect(count(answer, literature)).toBe(1);
      expect(count(answer, publicSearchNotice('later_unavailable'))).toBe(
        later,
      );
    }),
);

const web = '인터넷에서 검색해서 가능한 질환을 알려 주세요.';
test.each([
  ['shortcut', {}],
  ['typed', { entry: typedPossibilityEntry }],
])(
  'a request for web (%s) is still not answered after a later search failed',
  (_name, entry) =>
    withMigratedDatabase(async ({ database }) => {
      const world = await possibilityServiceFixture(database, {
        question: web,
        ...entry,
      });
      await world.start();
      const app = world.app();
      failLaterWebSearch(app, failures.provider_unavailable());
      app.search.mockResolvedValueOnce(citedWebSearch());
      expect(await app.send()).toMatchObject({ status: 'insufficient' });
      expect(app.saves).toEqual([]);
    }),
);

test('a later search with an unknown result saves the answer without sending it again', () =>
  withMigratedDatabase(async ({ database }) => {
    const world = await possibilityServiceFixture(database);
    await world.start();
    const app = world.app();
    failLaterWebSearch(app);
    app.search
      .mockResolvedValueOnce(citedWebSearch())
      .mockRejectedValue(new Error('synthetic unknown dispatch'));
    const answer = await reopenedAnswer(database, await app.send(), app);
    expect(app.search).toHaveBeenCalledTimes(2);
    expect(count(answer, publicSearchNotice('later_unavailable'))).toBe(1);
    expect(answer).not.toContain(publicSearchNotice('unavailable'));
    expect(answer).not.toContain(literature);
  }));
