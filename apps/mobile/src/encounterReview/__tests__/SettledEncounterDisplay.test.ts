import { AppState } from 'react-native';
import type { SqlDatabase } from '@orot/storage';
import type { EncounterPending } from '@orot/agent-runtime';
import { installReportAppState } from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { captureIndependentReadRevision } from '../../storage/protectedReadRevision';
import { readVisitProtectionGeneration } from '../localEncounterProtection';
import { settleEncounterDisplay } from '../settledEncounterDisplay';
import { EncounterReviewController } from '../controller';

jest.mock(
  '../../appointmentReminders/AppointmentPreparationSnapshotSurface',
  () => ({
    hasAppointmentPreparationSnapshotSurface: true,
  }),
);
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../storage/protectedReadRevision');
jest.mock('../localEncounterProtection');

const originalPhase = AppState.currentState;
afterEach(() => {
  AppState.currentState = originalPhase;
  jest.restoreAllMocks();
});

test.each([
  'current approval',
  'lock',
  'DB replacement',
  'selection',
  'revision',
  'missed lock',
] as const)(
  'parks display only when the original recording still owns it: %s',
  async scenario => {
    AppState.currentState = 'active';
    const move = installReportAppState();
    const listeners = new Set<(event: ConversationExecutionEvent) => void>();
    const emit = (event: ConversationExecutionEvent) => {
      for (const listener of [...listeners]) listener(event);
    };
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () =>
        AppState.currentState === 'active' ? 'active' : 'background',
      protectedDataAvailable: async () => true,
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    } as NonNullable<ReturnType<typeof conversationExecutionNative>>);
    let selectionCurrent = true;
    let currentGeneration = 'generation-A';
    let changedSelection = () => {};
    let changedRevision = () => {};
    jest
      .mocked(readVisitProtectionGeneration)
      .mockImplementation(async () => currentGeneration);
    jest.mocked(captureIndependentReadRevision).mockReturnValue({
      current: () => true,
      watch: retire => {
        changedRevision = retire;
        return () => {};
      },
    });
    const approval = new AbortController();
    const lifetime = new AbortController();
    const display = await settleEncounterDisplay({
      database: {} as SqlDatabase,
      sourceId: 'A',
      pending: approval.signal,
      lifetime: lifetime.signal,
      current: () => selectionCurrent,
      subscribe: changed => {
        changedSelection = changed;
        return () => {};
      },
    });
    expect(display).toBeDefined();
    const pending = {
      sourceId: 'A',
      threadId: 'approved',
      segments: [],
      candidates: [
        {
          id: 'candidate',
          kind: 'plan',
          speaker: 'unknown',
          text: 'original',
          evidence: [],
        },
      ],
      conflicts: [],
    } satisfies EncounterPending;
    const decide = jest.fn(async () => ({
      status: 'saved' as const,
      recordIds: ['saved'],
    }));
    const controller = new EncounterReviewController(
      'A',
      {
        restore: async () => ({
          status: 'pending',
          pending,
          display,
          retireSignal: approval.signal,
        }),
        start: async () => ({ status: 'idle' }),
        decide,
      },
      jest.fn(),
    );
    await controller.restore();
    const original = controller.state.pending;
    if (scenario === 'current approval') {
      controller.edit('candidate', 'text', 'edited');
      await controller.decide('approve');
      expect(decide).toHaveBeenCalledTimes(1);
      expect(controller.state.status).toBe('saved');
      lifetime.abort();
      return;
    }
    await move('background');
    emit({ kind: 'phase' });
    approval.abort();
    await move('active');
    expect(controller.state.pending).toBe(original);
    expect(controller.state.approvalRetired).toBe(true);
    controller.edit('candidate', 'text', 'edited');
    expect(controller.state.candidates[0]?.text).toBe('original');
    await controller.decide('approve');
    expect(decide).not.toHaveBeenCalled();

    if (scenario === 'lock') emit({ kind: 'protectedData', available: false });
    if (scenario === 'DB replacement') {
      await move('background');
      notifyLocalDataCleared();
      await move('active');
    }
    if (scenario === 'selection') {
      selectionCurrent = false;
      changedSelection();
    }
    if (scenario === 'revision') changedRevision();
    if (scenario === 'missed lock') {
      await move('background');
      currentGeneration = 'generation-B';
      await move('active');
    }
    if (scenario === 'lock' || scenario === 'missed lock') {
      expect(controller.state.pending).toBe(original);
      expect(readVisitProtectionGeneration).not.toHaveBeenCalled();
    } else expect(controller.state.pending).toBeUndefined();
    lifetime.abort();
  },
);

test('an already retired inference cannot publish an independent display', async () => {
  const retired = new AbortController();
  retired.abort();
  expect(
    await settleEncounterDisplay({
      database: {} as SqlDatabase,
      sourceId: 'A',
      pending: retired.signal,
      lifetime: new AbortController().signal,
      current: () => true,
      subscribe: jest.fn(),
    }),
  ).toBeUndefined();
});
