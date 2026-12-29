// Every model location stores, reopens and fails a possibility report in the same way. Synthetic data only.
import '../../../../test-support/mocks/memoryDatabase';
import {
  providerFailure,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { t } from '../../../i18n';
import { createApiKeyLanguageModelProvider } from '../../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { publicSearchNotice } from '../defaultPublicSearch';
import { apple } from '../testSupport/featureServiceFixtures';
import {
  citedWebSearch,
  failLaterWebSearch,
  failedWebSearch,
} from '../testSupport/laterWebSearch';
import { possibilityServiceFixture } from '../testSupport/possibilityServiceFixture';

type Service = Awaited<ReturnType<typeof possibilityServiceFixture>>;
type Select = Parameters<Service['app']>[1];
const anthropic = apiKeyProviderDescriptor('anthropic-api')!;

/** The production identity and limits of a location with a synthetic transport. */
function located(
  { kind, id, displayName, capabilities }: LanguageModelProvider,
  modelId: string,
  recipient: string,
  remote: boolean,
): Select {
  return (f, generate) => {
    const provider: LanguageModelProvider = {
      kind,
      id,
      displayName,
      generate,
      ...(remote
        ? { searchPublicWeb: f.search, reportOutputMaximum: () => 8192 }
        : {}),
      capabilities: {
        ...capabilities,
        streaming: false,
        toolCalling: true,
        contextWindowTokens: undefined,
      },
    };
    return {
      ...f.selected,
      provider,
      modelId,
      recipient,
      remoteProcessing: remote,
      selection: { providerId: provider.id, modelId },
      option: {
        ...apple,
        provider,
        modelId,
        privacyBoundary: remote ? 'selected-context-remote' : 'on-device',
        contextWindowTokens: 131_072,
      },
    } as unknown as typeof f.selected;
  };
}
const locations: Record<string, Select> = {
  'ChatGPT account': undefined,
  'Anthropic API': located(
    createApiKeyLanguageModelProvider({
      descriptor: anthropic,
      modelId: 'claude-synthetic',
      modelDisplayName: 'Synthetic Claude',
      requestKey: async () => null,
    }),
    'claude-synthetic',
    anthropic.recipient,
    true,
  ),
  'on-device': located(apple.provider, apple.modelId, 'on-device', false),
};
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
    let retry: (() => Promise<unknown>) | undefined;
    const outcome = await app.send({
      async onRetentionCandidate(candidate, signal) {
        retry = () => app.turn.save(candidate, signal);
        throw new Error('synthetic write failure');
      },
    });
    const asked = app.generate.mock.calls.length;
    const before = await world.reopened();
    await retry?.();
    expect(app.generate).toHaveBeenCalledTimes(asked);
    return {
      status: outcome.status,
      before: before ?? null,
      after: report(await world.reopened()),
    };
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

const run = (name: string, select: Select) =>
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
    for (const name of ['ChatGPT account', 'Anthropic API'])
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
