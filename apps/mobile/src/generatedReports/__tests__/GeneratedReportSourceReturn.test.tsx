import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { evidenceVisualRecords } from '../../../e2e/evidenceVisualFixtures';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  installReportAppState,
  reportNativeWitness,
} from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { GeneratedReportSourceDestination } from '../GeneratedReportSourceDestination';
import { openGeneratedReportReader } from '../readers';

jest.mock('../readers', () => ({ openGeneratedReportReader: jest.fn() }));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock(
  '../../appointmentReminders/AppointmentPreparationSnapshotSurface',
  () => ({
    hasAppointmentPreparationSnapshotSurface: true,
    AppointmentPreparationSnapshotSurface: ({
      children,
    }: {
      children: import('react').ReactNode;
    }) => children,
  }),
);

const phase = AppState.currentState;
afterEach(() => {
  AppState.currentState = phase;
  jest.restoreAllMocks();
});

test.each(['lock', 'database replacement'])(
  'keeps the archived citation on return and handles %s',
  async retirement => {
    AppState.currentState = 'active';
    const move = installReportAppState();
    const witness = reportNativeWitness();
    jest.mocked(conversationExecutionNative).mockReturnValue(witness.adapter);
    let databaseCurrent = true;
    const resolve = jest.fn().mockResolvedValue({
      kind: 'detail',
      owner: {
        sessionId: 'session',
        sessionVersion: 0,
        requestId: 'request',
        operationRunId: 'run',
        archiveCitation: { ordinal: 0, createdAt: '2030-01-01T00:00:00.000Z' },
      },
      reference: {
        sourceKind: 'personal_record',
        sourceId: 'record',
        sourceRevision: '1',
        evidenceId: 'evidence',
        evidenceRevision: '1',
        locator: { kind: 'local-evidence', token: '1' },
        effectiveTime: '2030-01-01T00:00:00.000Z',
        reviewState: 'reviewed',
      },
    });
    const read = jest.fn().mockResolvedValue({
      status: 'available',
      document: {
        sourceKind: 'personal_record',
        records: [evidenceVisualRecords.measurement],
      },
      retainedSourceCurrent: () => databaseCurrent,
    });
    jest.mocked(openGeneratedReportReader).mockResolvedValue({
      list: jest.fn(),
      read: jest.fn(),
      readBookmarkedDiseasePossibilities: jest.fn(),
      catalogOwnerCurrent: () => databaseCurrent,
      archivedSources: { resolve, read },
    });
    await render(
      <GeneratedReportSourceDestination
        active
        routeKey="citation"
        onBack={jest.fn()}
        selection={{
          target: {
            sessionId: 'session',
            sessionVersion: 0,
            turnId: 'turn',
            createdAt: '2030-01-01T00:00:00.000Z',
          },
          ordinal: 0,
        }}
      />,
    );
    const original = await screen.findByText('70.5 kg');
    await move('background');
    await move('active');
    expect(screen.getByText('70.5 kg')).toBe(original);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    if (retirement === 'lock') {
      await act(() => witness.set(false, true));
      expect(screen.getByText('70.5 kg')).toBe(original);
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledTimes(1);
    } else {
      await move('background');
      databaseCurrent = false;
      await move('active');
      expect(screen.queryByText('70.5 kg')).toBeNull();
      expect(
        screen.getByTestId('generated-report-source-unavailable'),
      ).toBeVisible();
    }
  },
);
