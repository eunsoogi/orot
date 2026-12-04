import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionAdapter } from '../../../ragConversation/conversationExecutionLease';
import { notifyLocalSourceDeleted } from '../../../storage/localDataClearEvents';
import { useEvidenceSourceDetailRead } from '../useEvidenceSourceDetailRead';
import type { EvidenceSourceReadResult } from '../evidenceRegistry';

jest.mock(
  '../../../appointmentReminders/AppointmentPreparationSnapshotSurface',
  () => ({
    hasAppointmentPreparationSnapshotSurface: true,
  }),
);
jest.mock('../../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each(['lock', 'delete', 'owner replacement'])(
  'settled archive evidence survives ordinary resumption and retires on %s',
  async retirement => {
    const previous = AppState.currentState;
    let ownerCurrent = true;
    let phase!: (next: AppStateStatus) => void;
    const app = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener) => {
        phase = listener;
        return { remove: jest.fn() };
      });
    type Handler = Parameters<ConversationExecutionAdapter['subscribe']>[0];
    let emit!: Handler;
    AppState.currentState = 'active';
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () =>
        AppState.currentState === 'active' ? 'active' : 'background',
      protectedDataAvailable: async () => true,
      subscribe(listener) {
        emit = listener;
        return () => {};
      },
      begin: jest.fn(),
      end: jest.fn(),
      isActive: jest.fn(),
    });
    const state: EvidenceSourceReadResult = {
      status: 'available',
      retainedSourceCurrent: () => ownerCurrent,
      document: { sourceKind: 'personal_record', records: [] },
    };
    const readColdSource = jest.fn(async () => state);
    const input: Parameters<typeof useEvidenceSourceDetailRead>[0] = {
      attempt: 0,
      reference: {
        sourceKind: 'personal_record',
        sourceId: 'synthetic-source',
        sourceRevision: '1',
        evidenceId: 'synthetic-evidence',
        evidenceRevision: '1',
        locator: { kind: 'local-evidence', token: '1' },
        effectiveTime: '2035-06-01T00:00:00.000Z',
        reviewState: 'reviewed',
      },
      sourceOwner: {
        sessionId: 'synthetic-owner',
        sessionVersion: 1,
        requestId: 'synthetic-request',
        operationRunId: 'synthetic-run',
        archiveCitation: { ordinal: 0, createdAt: '2035-06-01T00:00:00.000Z' },
      },
      readSource: jest.fn(),
      readColdSource,
    };
    const view = await renderHook(() => useEvidenceSourceDetailRead(input));
    try {
      await act(() => view.result.current.onHeaderLayout());
      await waitFor(() => expect(view.result.current.state).toBe(state));
      await act(() => {
        AppState.currentState = 'background';
        emit({ kind: 'phase' });
      });
      await act(() => {
        AppState.currentState = 'active';
      });
      expect(view.result.current.state).toBe(state);
      expect(readColdSource).toHaveBeenCalledTimes(1);
      await act(() => {
        if (retirement === 'lock')
          emit({ kind: 'protectedData', available: false });
        else if (retirement === 'delete') notifyLocalSourceDeleted();
        else {
          ownerCurrent = false;
          phase('active');
        }
      });
      expect(view.result.current.state.status).toBe('unavailable');
    } finally {
      await view.unmount();
      app.mockRestore();
      AppState.currentState = previous;
    }
  },
);
