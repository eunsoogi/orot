// Every model location stores, reopens and fails a possibility report in the same way. Synthetic data only.
import '../../../../test-support/mocks/memoryDatabase';
import { providerFailure } from '@orot/model-runtime';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { t } from '../../../i18n';
import { publicSearchNotice } from '../defaultPublicSearch';
import { possibilityModelLocations as locations } from '../testSupport/possibilityModelLocations';
import {
  citedWebSearch,
  failLaterWebSearch,
  failedWebSearch,
} from '../testSupport/laterWebSearch';
import { possibilityServiceFixture } from '../testSupport/possibilityServiceFixture';

type Service = Awaited<ReturnType<typeof possibilityServiceFixture>>;
/** Only a model with web search states how that search went. */
const searchNotes: readonly string[] = [
  publicSearchNotice('unavailable'),
  t('externalMedicalEvidence.answer.publicWebDisclaimer'),
];
const report = (answer?: string) =>
  answer
    ?.split('\n\n')
    .filter(part => !searchNotes.includes(part))
    .join('\n\n');

type Run = (world: Service, app: ReturnType<Service['app']>) => Promise<object>;
const cases: Record<string, Run> = {
  async 'saves a report and reopens it'(world, app) {
    const outcome = await app.send();
    if (outcome.status !== 'answer') return outcome;
    expect(await world.reopened()).toBe(outcome.answer);
    return { report: report(outcome.answer), saves: app.saves };
  },
  async 'keeps the answer when a save fails and stores it without asking again'(
    world,
    app,
  ) {
    const append = jest
      .spyOn(world.artifacts, 'append')
      .mockRejectedValueOnce(new Error('synthetic write failure'));
    try {
      const outcome = await app.send();
      expect(app.saves).toContain('synthetic write failure');
      const asked = app.generate.mock.calls.length;
      const before = await world.reopened();
      expect(before).toBeUndefined();
      await app.turn.retry(app.controller.signal);
      expect(app.generate).toHaveBeenCalledTimes(asked);
      const after = report(await world.reopened());
      expect(after).toEqual(expect.any(String));
      return { status: outcome.status, before: before ?? null, after };
    } finally {
      append.mockRestore();
    }
  },
  async 'stores no report when the model fails'(world, app) {
    app.generate.mockResolvedValue(
      providerFailure({
        code: 'internal_error',
        message: 'synthetic',
        retryable: false,
      }),
    );
    const outcome = await app.send();
    return {
      outcome,
      saves: app.saves,
      reopened: (await world.reopened()) ?? null,
    };
  },
};

const run = (name: string, select: Parameters<Service['app']>[1]) =>
  withMigratedDatabase(async ({ database }) => {
    const world = await possibilityServiceFixture(database);
    await world.start();
    const app = world.app('fresh', select);
    if (name === 'stores no report when the model fails')
      app.generate.mockReset();
    // Web search exists only for remote models, so it brings no source here.
    app.search.mockResolvedValue(
      providerFailure({
        code: 'internal_error',
        message: 'synthetic',
        retryable: false,
      }),
    );
    return cases[name]!(world, app);
  });

test.each(Object.keys(cases))('%s', async name => {
  const results: object[] = [];
  for (const select of Object.values(locations))
    results.push(await run(name, select));
  const [first, ...others] = results;
  expect(first).toMatchObject(
    name === 'stores no report when the model fails'
      ? {
          outcome: { status: 'failure', kind: 'provider_internal' },
          saves: [],
        }
      : name === 'saves a report and reopens it'
        ? { report: expect.any(String), saves: ['saved'] }
        : { status: 'answer', after: expect.any(String) },
  );
  for (const other of others) expect(other).toEqual(first);
});

test.each([
  ['only a later web search failed', 2, citedWebSearch, 'later_unavailable'],
  ['every web search failed', 1, failedWebSearch, 'unavailable'],
] as const)(
  'each model with web search shows and stores the same notice when %s',
  async (_case, sent, first, status) => {
    const answers: (string | undefined)[] = [];
    for (const name of ['ChatGPT account', 'Anthropic API'] as const)
      await withMigratedDatabase(async ({ database }) => {
        const world = await possibilityServiceFixture(database);
        await world.start();
        const app = world.app('fresh', locations[name]);
        failLaterWebSearch(app);
        app.search.mockResolvedValueOnce(first());
        const outcome = await app.send();
        expect(app.search).toHaveBeenCalledTimes(sent);
        const saved = await world.reopened();
        expect(outcome).toMatchObject({ status: 'answer', answer: saved });
        answers.push(saved);
      });
    const notices = (['later_unavailable', 'unavailable'] as const).filter(
      value => answers[0]?.includes(publicSearchNotice(value)),
    );
    expect(notices).toEqual([status]);
    expect(answers[1]).toBe(answers[0]);
  },
);
