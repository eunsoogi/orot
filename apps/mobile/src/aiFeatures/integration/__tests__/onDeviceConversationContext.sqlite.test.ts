import '../testSupport/remoteConversationKeychain';
import {
  conversationSummaryFits,
  type ConversationSummaryInput,
} from '@orot/agent-runtime';
import {
  providerSuccess,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import * as diagnostics from '../../../providers/diagnostics';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import { KeychainProviderSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import type { ProviderSelectionStore } from '../../../providers/selection/types';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import {
  checkpointCount,
  sessionFixture,
  withPromptCheckpointFile,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createAiFeatureServices } from '../featureServices';
import { localData, selectionStore } from '../featureServiceFixtures';
import { onDeviceConversationHistory } from '../remoteConversationBudget';
import type { runRagConversationTurn } from '../../../ragConversation/service';

/**
 * #2627 step D: the selected on-device model summarizes older turns of the
 * same session inside its own window. Synthetic turns and a stub model only;
 * no device, simulator or real model.
 */
const WINDOW = 4096;
const modelId = createAppleSelectionOption('available').modelId;
const summaryText = 'Synthetic on-device summary.';
const padding = 'detail '.repeat(60);

type Seen = {
  turns: string[];
  summary?: string;
  omitted?: boolean;
};

function onDeviceModel(window = WINDOW) {
  const requests: LanguageModelRequest[] = [];
  let onCall: (() => void) | undefined;
  const generate = jest.fn(async (request: LanguageModelRequest) => {
    requests.push(request);
    onCall?.();
    return providerSuccess<LanguageModelResponse>({
      text: summaryText,
      toolCalls: [],
      finishReason: 'complete',
    });
  });
  const base = createAppleSelectionOption('available', window);
  const option = {
    ...base,
    provider: {
      ...base.provider,
      generate,
      stream: undefined,
    },
  };
  return {
    option,
    generate,
    requests,
    interrupt(run: () => void) {
      onCall = run;
    },
  };
}

function conversation(
  model: ReturnType<typeof onDeviceModel>,
  target: {
    storage: ReturnType<typeof createConversationArtifactStorage>;
    session: { id: string; version: number };
  },
  store: ProviderSelectionStore = selectionStore({
    providerId: APPLE_PROVIDER_ID,
    modelId,
  }),
) {
  const seen: Seen[] = [];
  const authorize = jest.fn(async () => 'authorized' as const);
  const runner: typeof runRagConversationTurn = async options => {
    seen.push({
      turns: (options.validatedPriorTurns ?? []).map(t => t.question),
      ...(options.priorDialogueSummary
        ? { summary: options.priorDialogueSummary }
        : {}),
      omitted: options.priorDialogueOmitted,
    });
    return { status: 'answer', answer: 'Synthetic answer.', citations: [] };
  };
  const services = createAiFeatureServices(
    { authorize },
    {
      selectedAi: {
        selectionStore: store,
        loadAppleOption: async () => model.option,
      },
      loadLocalData: async () => ({
        ...localData([]).data,
        openConversationArtifactStorage: async () => target.storage,
      }),
      ragRunner: runner,
      externalQueryConsent: { authorize: async () => 'denied' },
      externalEvidence: { search: async () => ({ status: 'empty' }) },
    },
  );
  return {
    seen,
    authorize,
    send(signal?: AbortSignal) {
      return services.sendRagMessage('고마워요.', [], signal, {
        inputOrigin: 'composer',
        suppressContextualOpening: true,
        retentionSession: target.session,
      });
    },
  };
}

async function longSession(
  path: string,
  count: number,
  answer: (n: number) => string = n => `Synthetic answer turn-${n}. ${padding}`,
) {
  const first = await sessionFixture(path);
  for (let n = 1; n <= count; n++) {
    const row = {
      id: `turn-${n}`,
      sessionId: first.session.id,
      createdAt: `2026-12-01T00:${String(n).padStart(2, '0')}:00.000Z`,
      question: `Synthetic question turn-${n}`,
    };
    await first.storage.startRequest({ ...row, sessionVersion: 0 });
    await first.storage.append({
      ...row,
      providerId: APPLE_PROVIDER_ID,
      modelId,
      status: 'complete',
      answer: answer(n),
      sources: [],
    });
  }
  return first;
}

const question = (n: number) => `Synthetic question turn-${n}`;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => question(from + i));
const summaryInputs = (model: ReturnType<typeof onDeviceModel>) =>
  model.requests.map(r => {
    const data = r.messages[1]!;
    if (data.role !== 'user') throw new Error('Unexpected summary request');
    return JSON.parse(data.content as string) as ConversationSummaryInput;
  });

afterEach(() => jest.restoreAllMocks());

test('a session inside the on-device budget is sent whole, with no summary call', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 6, n => `Synthetic answer turn-${n}`);
    try {
      const model = onDeviceModel();
      const live = conversation(model, first);
      expect(await live.send()).toMatchObject({ status: 'answer' });
      expect(model.generate).not.toHaveBeenCalled();
      expect(live.seen).toEqual([{ turns: range(1, 6), omitted: false }]);
      expect(await checkpointCount(first.fixture.database)).toBe(0);
    } finally {
      first.fixture.close();
    }
  });
});

test('a long session is summarized on device in bounded steps, then reused after reopening', async () => {
  const report = jest.spyOn(diagnostics, 'providerDiagnostic');
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 20);
    const model = onDeviceModel();
    try {
      const { budget, bound } = onDeviceConversationHistory(WINDOW);
      expect(budget).toBe(2048);
      expect(bound).toEqual({
        contextWindowTokens: 4096,
        maxOutputTokens: 1024,
      });
      const live = conversation(model, first);

      // Step 1: the oldest batch that fits one on-device request is summarized.
      expect(await live.send()).toMatchObject({ status: 'answer' });
      expect(model.generate).toHaveBeenCalledTimes(1);
      const [batch] = summaryInputs(model);
      expect(batch!.previousSummary).toBeUndefined();
      const covered = batch!.turns.length;
      expect(covered).toBeGreaterThan(0);
      expect(covered).toBeLessThan(16);
      expect(batch!.turns.map(t => t.question)).toEqual(range(1, covered));
      // The request carries only eligible turn text, fits the window, and
      // carries the on-device response limit. It never asks for consent.
      expect(model.requests[0]!.maxOutputTokens).toBe(1024);
      expect(model.requests[0]!.tools).toBeUndefined();
      expect(conversationSummaryFits(batch!, bound)).toBe(true);
      expect(
        conversationSummaryFits(
          { turns: [...batch!.turns, batch!.turns[0]!] },
          bound,
        ),
      ).toBe(false);
      expect(live.authorize).not.toHaveBeenCalled();
      // Turns between the batch and the sent tail are reported, not dropped.
      expect(live.seen[0]!.summary).toBeUndefined();
      expect(live.seen[0]!.omitted).toBe(true);
      expect(live.seen[0]!.turns.at(-1)).toBe(question(20));
      expect(live.seen[0]!.turns.length).toBeGreaterThanOrEqual(4);

      // Following requests extend the same checkpoint until it covers 1..16.
      let sends = 1;
      while (live.seen.at(-1)!.summary === undefined && sends < 6) {
        await live.send();
        sends++;
      }
      const calls = model.generate.mock.calls.length;
      expect(calls).toBe(sends);
      const inputs = summaryInputs(model);
      const order = inputs.flatMap(input => input.turns.map(t => t.question));
      expect(order).toEqual(range(1, order.length));
      for (const later of inputs.slice(1))
        expect(later.previousSummary).toBe(summaryText);
      const done = live.seen.at(-1)!;
      expect(done.summary).toBe(summaryText);
      expect(done.omitted).toBe(false);
      expect(done.turns).toEqual(range(order.length + 1, 20));
      expect(done.turns.length).toBeGreaterThanOrEqual(4);
      expect(await checkpointCount(first.fixture.database)).toBe(1);
    } finally {
      first.fixture.close();
    }

    // A new process reuses the checkpoint without another summary call.
    const reopened = openSqliteTestDatabase(path);
    try {
      const storage = createConversationArtifactStorage(reopened.database);
      const again = onDeviceModel();
      const live = conversation(again, {
        storage,
        session: { id: 'synthetic-session', version: 0 },
      });
      expect(await live.send()).toMatchObject({ status: 'answer' });
      expect(again.generate).not.toHaveBeenCalled();
      expect(live.seen[0]).toMatchObject({
        summary: summaryText,
        omitted: false,
      });
      expect(live.seen[0]!.turns.at(-1)).toBe(question(20));
    } finally {
      reopened.close();
    }
  });
  const log = JSON.stringify(report.mock.calls);
  for (const secret of [summaryText, 'Synthetic question', 'Synthetic answer'])
    expect(log).not.toContain(secret);
});

async function compact(
  model: ReturnType<typeof onDeviceModel>,
  target: Parameters<typeof conversation>[1],
  store?: ProviderSelectionStore,
) {
  const live = conversation(model, target, store);
  for (let i = 0; i < 6 && live.seen.at(-1)?.summary === undefined; i++)
    await live.send();
  expect(live.seen.at(-1)!.summary).toBe(summaryText);
  return live;
}

test('a deleted covered turn, or a different model window, never reuses the old summary', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 20);
    try {
      await compact(onDeviceModel(), first);

      // A changed window is another model route: start over.
      const larger = onDeviceModel(8192);
      const other = conversation(larger, first);
      await other.send();
      expect(larger.generate).toHaveBeenCalled();
      expect(summaryInputs(larger)[0]!.previousSummary).toBeUndefined();

      // Deleting a covered turn invalidates the summary: start over without it.
      await first.fixture.database.execute(
        'DELETE FROM conversation_artifacts WHERE id=?',
        ['turn-2'],
      );
      const model = onDeviceModel();
      const live = conversation(model, first);
      await live.send();
      const [restart] = summaryInputs(model);
      expect(restart!.previousSummary).toBeUndefined();
      expect(restart!.turns[0]!.question).toBe(question(1));
      expect(restart!.turns.map(t => t.question)).not.toContain(question(2));
      for (const seen of live.seen)
        expect(seen.turns).not.toContain(question(2));
    } finally {
      first.fixture.close();
    }
  });
});

test('switching away from the on-device model and back does not revive its summary', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 20);
    try {
      const store = new KeychainProviderSelectionStore();
      await store.save({ providerId: APPLE_PROVIDER_ID, modelId });
      await compact(onDeviceModel(), first, store);
      await store.save({
        providerId: 'chatgpt-plan:synthetic:model',
        modelId: 'model',
      });
      await store.save({ providerId: APPLE_PROVIDER_ID, modelId });
      const model = onDeviceModel();
      const live = conversation(model, first, store);
      await live.send();
      expect(model.generate).toHaveBeenCalled();
      expect(summaryInputs(model)[0]!.previousSummary).toBeUndefined();
    } finally {
      first.fixture.close();
    }
  });
});

test('cancelling during the on-device summary sends nothing and saves no checkpoint', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 20);
    try {
      const model = onDeviceModel();
      const controller = new AbortController();
      model.interrupt(() => controller.abort());
      const live = conversation(model, first);
      const outcome = await live.send(controller.signal);
      expect(outcome).toMatchObject({ status: 'failure', kind: 'cancelled' });
      expect(live.seen).toHaveLength(0);
      expect(await checkpointCount(first.fixture.database)).toBe(0);
    } finally {
      first.fixture.close();
    }
  });
});
