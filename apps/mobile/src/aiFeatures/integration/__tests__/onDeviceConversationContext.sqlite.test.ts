import '../testSupport/remoteConversationKeychain';
import * as diagnostics from '../../../providers/diagnostics';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import {
  checkpointCount,
  withPromptCheckpointFile,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  conversation,
  longSession,
  onDeviceModel,
  question,
  range,
  summaryInputs,
  summaryText,
} from '../testSupport/onDeviceConversationFixture';

/**
 * #2627 step D: the selected on-device model summarizes older turns of the
 * same session inside its own window. Synthetic turns and a stub model only;
 * no device, simulator or real model.
 */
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

test('a long session is summarized in checked bounded requests before answering, then reused after reopening', async () => {
  const report = jest.spyOn(diagnostics, 'providerDiagnostic');
  await withPromptCheckpointFile(async path => {
    const window = 5300;
    const first = await longSession(
      path,
      20,
      n =>
        `Synthetic answer turn-${n}. ${'detail '.repeat(n <= 16 ? 130 : 60)}`,
    );
    const model = onDeviceModel(window);
    try {
      const live = conversation(model, first);
      expect(await live.send()).toMatchObject({ status: 'answer' });
      expect(model.generate.mock.calls.length).toBeGreaterThan(1);
      const inputs = summaryInputs(model);
      expect(inputs[0]!.previousSummary).toBeUndefined();
      const order = inputs.flatMap(input => input.turns.map(t => t.question));
      // Scoped instructions leave room for one additional verbatim turn.
      expect(order).toEqual(range(1, 15));
      for (const later of inputs.slice(1))
        expect(later.previousSummary).toBe(summaryText);
      for (const request of model.requests) {
        expect(request.tools).toBeUndefined();
        expect(
          (await model.measure(request)) + request.maxOutputTokens! + 256,
        ).toBeLessThanOrEqual(window);
      }
      // The actual whole request exceeded the window; the admitted latest
      // five with the summary have answer room. The app never emits an
      // interim partial history with a misleading notice.
      expect(await model.measure(model.measuredRequests[0]!)).toBeGreaterThan(
        window - 1280,
      );
      expect(await model.measure(model.answers[0]!)).toBeLessThanOrEqual(
        window - 1280,
      );
      expect(live.authorize).not.toHaveBeenCalled();
      expect(live.seen).toEqual([
        { turns: range(16, 20), summary: summaryText, omitted: false },
      ]);
      expect([...order, ...live.seen[0]!.turns]).toEqual(range(1, 20));
      expect(await checkpointCount(first.fixture.database)).toBe(1);
    } finally {
      first.fixture.close();
    }

    // A new process reuses the checkpoint without another summary call.
    const reopened = openSqliteTestDatabase(path);
    try {
      const storage = createConversationArtifactStorage(reopened.database);
      const again = onDeviceModel(5300);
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
