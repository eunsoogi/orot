import type { ExecutionConsentPort } from '@orot/agent-runtime';
import {
  InMemoryFakeLanguageModelProvider,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { setupAutomatic } from '../../../../../packages/storage/__tests__/visitQuestionAutomaticSupport';
import { markSettingsOnlyExecutionConsent } from '../../agent/execution/settingsOnlyExecutionConsent';
import { createConversationLocalAccess } from '../../aiFeatures/integration/conversationLocalAccess';
import * as discoveryModule from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { selectedTextProvider } from '../../providers/testSupport/selectedTextProvider';
import * as notificationModule from '../../replyNotifications/replyNotificationStorage';
import type { ConversationArtifact } from '../../storage/conversationArtifactTypes';
import * as storageModule from '../../storage/conversationArtifactStorage';
import * as storeModule from '../../storage/carriedSummaryStore';
import {
  carriedSummaryModules,
  openCarriedSummaryRuns,
} from '../carriedSummaryRuns';
import * as writerModule from '../writeCarriedSummary';
import { later, syntheticReports } from './syntheticReports';

carriedSummaryModules.store = async () => storeModule;
carriedSummaryModules.writer = async () => writerModule;
const { readCarriedSummary } = storeModule;
const { readFileSync } = require('node:fs') as {
  readFileSync(path: string): { includes(text: string): boolean };
};

/** Synthetic selections. Only the declared window may change a size. */
export const routes = {
  'on-device': { remote: false, contextWindowTokens: 8192 },
  'private cloud compute': { remote: true, contextWindowTokens: 32_768 },
  remote: { remote: true, contextWindowTokens: 200_000 },
} as const;
type Route = { remote: boolean; contextWindowTokens?: number };
export const routeNames = Object.keys(routes) as (keyof typeof routes)[];

export const summaryAnswer = (...claims: string[]) =>
  JSON.stringify({ claims });

/** Text that must never be read for a summary. */
export const memoryMarker = 'Gedaechtnis-Notiz';

/** Every read is awaited in memory, so a few turns of the event loop settle a
 * finished run and would also show a request that should not exist. */
export async function settle() {
  for (let i = 0; i < 40; i++)
    await new Promise(resolve => setTimeout(() => resolve(undefined), 1));
}

/** One synthetic database with the saving paths that the app uses. */
export async function carriedSummaryHarness(path: string, route: Route) {
  const recap = await setupAutomatic(path);
  const { database, records } = recap;
  await records.put('health_observation', reportObservation);
  await records.put('health_observation', {
    ...reportObservation,
    id: 'unrelated-record',
    concept: 'body_mass',
    effectiveAt: '2034-06-01T01:00:00Z',
    value: { kind: 'text', text: memoryMarker },
  });
  const access = createConversationLocalAccess(
    database,
    () => {
      throw new Error('No local data is read here.');
    },
    {
      storage: async () => storageModule,
      notifications: async () => notificationModule,
      discovery: async () => discoveryModule,
    },
  );
  const storage = await access.openConversationArtifactStorage();
  const generation = await storage.currentGeneration();
  await storage.createSession('session', generation);

  const requests: LanguageModelRequest[] = [];
  let respond: () => string | Promise<string> = () =>
    summaryAnswer('새 요약 문장입니다.');
  let finishReason: LanguageModelResponse['finishReason'] = 'complete';
  const provider: LanguageModelProvider = new InMemoryFakeLanguageModelProvider(
    { id: 'summary-model', capabilities: { streaming: false } },
  );
  provider.generate = async request => {
    requests.push(request);
    return {
      ok: true,
      value: { text: await respond(), toolCalls: [], finishReason },
    };
  };
  const authorize = jest.fn<
    ReturnType<ExecutionConsentPort['authorize']>,
    Parameters<ExecutionConsentPort['authorize']>
  >(async () => 'authorized');
  const consent: ExecutionConsentPort = { authorize };
  markSettingsOnlyExecutionConsent(consent);
  let selectedRoute = route;
  let close = () => {};
  const base = {
    ...recap,
    consent,
    storage,
    provider,
    requests,
    authorize,
    respond: (next: typeof respond) => {
      respond = next;
    },
    finishWith: (next: typeof finishReason) => {
      finishReason = next;
    },
    select: (next: Route) => {
      selectedRoute = next;
    },
    enterApp() {
      close();
      close = openCarriedSummaryRuns({
        consent,
        resolveSelected: async () => {
          const selected = selectedTextProvider(provider, selectedRoute.remote);
          const { contextWindowTokens } = selectedRoute;
          return {
            ...selected,
            option: {
              ...selected.option,
              ...(contextWindowTokens ? { contextWindowTokens } : {}),
            },
          };
        },
      });
    },
    leaveApp() {
      close();
      close = () => {};
    },
    close() {
      close();
      recap.close();
    },
    /** What the last request sent besides its instruction. */
    input() {
      const message = requests.at(-1)!.messages[1]!;
      if (message.role !== 'user') throw new Error('No input was sent.');
      return JSON.parse(String(message.content));
    },
    summary: async () => (await readCarriedSummary(database))?.claims,
    inFile: (text: string) => readFileSync(path).includes(text),
    async turn(
      id: string,
      createdAt: string,
      fields: Partial<ConversationArtifact> = {},
    ) {
      const value: ConversationArtifact = {
        id,
        sessionId: 'session',
        createdAt,
        question: `질문 ${id}`,
        answer: `대답 ${id}`,
        providerId: 'synthetic',
        modelId: 'synthetic',
        status: 'complete',
        sources: [],
        citations: [],
        ...fields,
      };
      await storage.startRequest({
        id,
        sessionId: value.sessionId,
        sessionVersion: 0,
        question: value.question,
        createdAt,
        ...(value.submittedInput
          ? { submittedInput: value.submittedInput }
          : {}),
      });
      await storage.append(value);
    },
  };
  return { ...base, ...syntheticReports(base) };
}
export type CarriedSummaryHarness = Awaited<
  ReturnType<typeof carriedSummaryHarness>
>;

export { later };

export async function withCarriedSummary(
  route: Route,
  exercise: (f: CarriedSummaryHarness) => Promise<void>,
) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-carried-summary-'));
  try {
    const f = await carriedSummaryHarness(join(directory, 'app.db'), route);
    try {
      f.enterApp();
      await exercise(f);
      await settle();
    } finally {
      f.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
