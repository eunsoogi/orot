import '../testSupport/remoteConversationKeychain';
import { conversationSummaryFits } from '@orot/agent-runtime';
import * as diagnostics from '../../../providers/diagnostics';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import {
  checkpointCount,
  withPromptCheckpointFile,
} from '../../../storage/testSupport/promptCheckpointSessions';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { conversationHistorySizes } from '../remoteConversationBudget';
import {
  WINDOW,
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

test('a long session is summarized on device in bounded steps, then reused after reopening', async () => {
  const report = jest.spyOn(diagnostics, 'providerDiagnostic');
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 20);
    const model = onDeviceModel();
    try {
      const { budget, bound } = conversationHistorySizes({
        contextWindowTokens: WINDOW,
      }).bounded!;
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
