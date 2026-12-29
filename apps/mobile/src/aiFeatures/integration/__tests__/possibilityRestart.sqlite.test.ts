// A possibility question stopped on its real send path continues in a restarted app. Synthetic data only.
import '../../../../test-support/mocks/memoryDatabase';
import { providerFailure } from '@orot/model-runtime';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { t } from '../../../i18n';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import { publicSearchNotice } from '../defaultPublicSearch';
import { failLaterWebSearch } from '../testSupport/laterWebSearch';
import {
  defaultPossibilityQuestion,
  isWebConsent,
  pauseWhen,
  possibilityServiceFixture,
  typedPossibilityEntry,
} from '../testSupport/possibilityServiceFixture';

const web = '인터넷에서 검색해서 가능한 질환을 알려 주세요.';
const literature = '관련 논문을 찾아서 가능한 질환을 설명해 주세요.';

test.each([
  ['shortcut', defaultPossibilityQuestion, false, 'before', 'answer'],
  ['shortcut', defaultPossibilityQuestion, false, 'after', 'answer'],
  [
    'typed report',
    '질환 가능성 보고서를 만들어 주세요.',
    true,
    'before',
    'answer',
  ],
  ['typed web request', web, true, 'before', 'answer'],
  ['typed web request', web, true, 'after', 'answer'],
  // No synthetic paper exists, so the question still ends without an answer.
  ['typed literature request', literature, true, 'before', 'insufficient'],
] as const)(
  '%s: "%s" (typed: %s) stopped %s its search ends as %s after a restart',
  (_name, question, typed, when, expected) =>
    withMigratedDatabase(async ({ database }) => {
      const world = await possibilityServiceFixture(database, {
        question,
        ...(typed ? { entry: typedPossibilityEntry } : {}),
      });
      await world.start();
      const first = world.app();
      await pauseWhen(first, request =>
        when === 'after'
          ? first.search.mock.calls.length > 0
          : isWebConsent(request),
      );
      // The saved identity keeps the form of a question that was stopped before
      // the app had recovery rules, so both continue through the same check.
      const saved = await world.savedInput();
      expect(saved).toBeTruthy();
      expect(saved).not.toMatch(
        /allowUnofferedToolRecovery|allowOptionalExternalFallback/u,
      );

      const restarted = world.app('restarted');
      const resumed = (await restarted.resume()) as {
        outcome?: RagConversationOutcome;
      };
      const outcome = resumed.outcome!;
      expect(outcome.status).toBe(expected);
      expect(restarted.search).toHaveBeenCalledTimes(when === 'before' ? 1 : 0);
      if (outcome.status !== 'answer') return;
      expect(restarted.saves).toEqual(['saved']);
      expect(await world.reopened()).toBe(outcome.answer);
    }),
);

test('a web search that fails after a restart is announced once, also in the saved report', () =>
  withMigratedDatabase(async ({ database }) => {
    const world = await possibilityServiceFixture(database);
    await world.start();
    await pauseWhen(world.app(), isWebConsent);
    const restarted = world.app('restarted');
    restarted.search.mockResolvedValue(
      providerFailure({
        code: 'internal_error',
        message: 'synthetic',
        retryable: false,
      }),
    );
    expect(await restarted.resume()).toMatchObject({
      outcome: { status: 'answer' },
    });
    const saved = await world.reopened();
    expect(saved?.split(publicSearchNotice('unavailable'))).toHaveLength(2);
    expect(saved).not.toContain(
      t('ragConversation.unreadSource.externalMedical'),
    );
  }));

test('only the later web search is announced when the first one succeeded before a restart', () =>
  withMigratedDatabase(async ({ database }) => {
    const world = await possibilityServiceFixture(database);
    await world.start();
    const first = world.app();
    await pauseWhen(first, () => first.search.mock.calls.length > 0);
    const restarted = world.app('restarted');
    failLaterWebSearch(restarted);
    expect(await restarted.resume()).toMatchObject({
      outcome: { status: 'answer' },
    });
    expect(restarted.search).toHaveBeenCalledTimes(1);
    const saved = await world.reopened();
    expect(saved?.split(publicSearchNotice('later_unavailable'))).toHaveLength(
      2,
    );
    expect(saved).not.toContain(publicSearchNotice('unavailable'));
  }));
