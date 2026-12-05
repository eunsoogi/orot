import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { now } from '../src/agent/visitQuestions/testing/persistenceFixtures';
import { periodWindow } from '../src/agent/visitQuestions/testing/healthContextFixture';
import { healthContextRevision } from '../src/healthEvidence/healthContext/scope';
import { commitHealthKitChanges } from '../src/healthkit/commitHealthKitChanges';
import { commitObservedCommonPage } from '../src/healthkit/commonObservations/commitObservedCommonPage';
import { notifyLocalSourceDeleted } from '../src/storage/localDataClearEvents';
import { create } from '../src/routes/overview/testSupport/overviewVisitContinuityFixture';
import {
  mountVisitDeletionScope,
  unrelatedObservationId,
  type VisitMode,
} from '../test-support/overviewVisitDeletionScopeFixture';

jest.mock(
  '../src/appointmentReminders/appointmentReminderDefaultLoader',
  () => ({ defaultReminderAppointmentLoader: jest.fn() }),
);
jest.mock('../src/ragConversation/conversationExecutionNative');
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

let originalPhase = AppState.currentState;
beforeEach(() => {
  originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  AppState.currentState = originalPhase;
  jest.useRealTimers();
});

async function showVisit(mode: VisitMode, f: { body: () => unknown }) {
  if (mode === 'generated') {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
  }
  await waitFor(() => expect(f.body()).not.toBeNull());
}

test.each(['saved', 'generated'] as const)(
  'a %s medication period Visit after its medication definition is deleted: saved rows stay, a generated turn is withdrawn',
  async mode => {
    const f = await mountVisitDeletionScope(mode, {
      periodCitation: true,
      topic: 'medications',
    });
    try {
      await showVisit(mode, f);
      // A medication definition has no occurrence time; it still contributes.
      await act(async () => {
        const deleted = await commitHealthKitChanges(f.saved.records, async w =>
          Number(await w.delete('medication_definition', 'medication-1')),
        );
        expect(deleted).toBe(1);
      });
      // #3142: the saved question rows stay as saved; only the generated
      // conversation turn is withdrawn.
      if (mode === 'saved')
        expect(await f.saved.records.list('visit_question')).toHaveLength(1);
      else await waitFor(() => expect(f.body()).toBeNull());
    } finally {
      await f.close();
    }
  },
);

test.each([
  ['one second before the window', '2026-09-30T23:59:59Z', 'heart_rate'],
  ['at the exclusive window end', '2026-10-05T00:00:00Z', 'heart_rate'],
  ['of another topic inside the window', '2026-10-02T12:00:00Z', 'step_count'],
] as const)(
  'a generated measurement Visit stays, without reads, after deleting a row %s',
  async (_name, effectiveAt, concept) => {
    const f = await mountVisitDeletionScope('generated', {
      periodCitation: true,
    });
    try {
      await showVisit('generated', f);
      const id = 'synthetic-probe';
      await f.saved.records.put('health_observation', {
        ...f.saved.observation,
        id,
        concept,
        effectiveAt,
      });
      const scope = {
        kind: 'health_context_period',
        version: 1,
        topic: 'measurements',
        window: periodWindow,
      } as const;
      const facts = async () =>
        healthContextRevision(
          scope,
          await f.saved.read(periodWindow, ['measurements']),
        );
      const before = await facts();
      const reads = f.reads();
      await act(async () => f.remove(id));
      // The cited aggregate is unchanged, so the questions are too.
      expect(await facts()).toBe(before);
      expect(f.body()).toBeVisible();
      expect(f.reads()).toEqual(reads);
    } finally {
      await f.close();
    }
  },
);

test('an unnamed deletion is applied by the conversation store without a card check', async () => {
  const f = await mountVisitDeletionScope('generated');
  try {
    await showVisit('generated', f);
    const reads = f.reads();
    // The scope is unknown, so the turn is withdrawn once, by the store.
    await act(async () => notifyLocalSourceDeleted('healthkit'));
    await waitFor(() => expect(f.body()).toBeNull());
    // The card itself re-checks no citation (the saved fallback may re-read).
    expect(f.reads().citationChecks).toBe(reads.citationChecks);
  } finally {
    await f.close();
  }
});

test('a saved Visit is shown after one read of its question list and no row re-read', async () => {
  const f = await mountVisitDeletionScope('saved', { periodCitation: true });
  try {
    await showVisit('saved', f);
    expect(f.reads()).toMatchObject({
      saved: 1,
      questionList: 1,
      questionRow: 0,
    });
  } finally {
    await f.close();
  }
});

test.each(['saved', 'generated'] as const)(
  'a %s period Visit after a HealthKit edit moves an in-period row out: saved rows stay, a generated turn is withdrawn',
  async mode => {
    const f = await mountVisitDeletionScope(mode, { periodCitation: true });
    try {
      await showVisit(mode, f);
      await act(async () => {
        const result = await commitObservedCommonPage({
          repository: f.saved.records,
          feature: 'heartRate',
          candidates: [
            { ...f.saved.observation, effectiveAt: '2012-01-01T00:00:00Z' },
          ],
          deletedIds: new Set(),
          cursorToCommit: 'synthetic-cursor',
          checkpointKey: 'synthetic-checkpoint',
          now: () => now,
          assertCurrent: () => {},
        });
        expect(result).toEqual({ upserted: 1, deleted: 0 });
      });
      // #3142: the saved question rows stay as saved; only the generated
      // conversation turn is withdrawn.
      if (mode === 'saved')
        expect(await f.saved.records.list('visit_question')).toHaveLength(1);
      else await waitFor(() => expect(f.body()).toBeNull());
    } finally {
      await f.close();
    }
  },
);

test.each([
  ['an unrelated', false],
  ['a cited', true],
] as const)(
  'a saved Visit whose first read overlaps %s deletion is read once more only when it is cited',
  async (_name, cited) => {
    const f = await mountVisitDeletionScope('saved', {
      duringFirstRead: remove =>
        remove(cited ? 'period-observation' : unrelatedObservationId),
    });
    try {
      if (cited) {
        await waitFor(() => expect(f.reads().saved).toBe(2));
        expect(f.body()).toBeNull();
      } else {
        await waitFor(() => expect(f.body()).not.toBeNull());
        expect(f.reads()).toMatchObject({ saved: 1, questionList: 1 });
      }
    } finally {
      await f.close();
    }
  },
);

test.each([
  ['an unrelated', false],
  ['a cited', true],
] as const)(
  'a saved Visit read with %s deletion announced as it completes keeps the saved rows',
  async (_name, cited) => {
    const f = await mountVisitDeletionScope('saved', {
      announcedAfterFirstRead: cited
        ? 'period-observation'
        : unrelatedObservationId,
    });
    try {
      await waitFor(() => expect(f.reads().saved).toBeGreaterThan(0));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1000);
      });
      // #3142: deleting a row inside the cited period keeps the saved rows.
      expect(await f.saved.records.list('visit_question')).toHaveLength(1);
      if (!cited) {
        expect(f.body()).toBeVisible();
        expect(f.reads().saved).toBe(1);
      }
    } finally {
      await f.close();
    }
  },
);
