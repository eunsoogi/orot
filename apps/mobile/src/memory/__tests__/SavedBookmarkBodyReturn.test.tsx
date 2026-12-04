import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  installReportAppState,
  reportNativeWitness,
} from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { openSavedGeneratedReportReferences } from '../openSavedGeneratedReportReferences';
import { bindSavedMemoryDatabase } from '../savedMemoryReturn';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import type { SavedMemory } from '../unifiedSavedMemories';

jest.mock('../openSavedGeneratedReportReferences', () => ({
  openSavedGeneratedReportReferences: jest.fn(),
}));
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
const before = AppState.currentState;
afterEach(() => {
  AppState.currentState = before;
  jest.restoreAllMocks();
});

test.each(['answer', 'report'])(
  'keeps the same saved %s body during reproof',
  async kind => {
    AppState.currentState = 'active';
    const move = installReportAppState();
    const witness = reportNativeWitness();
    jest.mocked(conversationExecutionNative).mockReturnValue(witness.adapter);
    const record = {
      id: 'saved',
      artifactId: 'synthetic',
      text: 'Saved reference',
      createdAt: Date.parse('2030-01-01T00:00:00.000Z'),
    };
    const rows: SavedMemory[] = [
      kind === 'answer'
        ? { ...record, sourceKind: 'saved_conversation_answer' }
        : {
            ...record,
            sourceKind: 'saved_generated_report',
            reportKind: 'visit_questions',
          },
    ];
    bindSavedMemoryDatabase(rows, () => true);
    const body = 'Synthetic body from the saved original';
    const answer = jest.fn().mockResolvedValue(body);
    const report = jest
      .fn()
      .mockResolvedValue([
        { id: 'question', questionText: body, rationale: 'Reason' },
      ]);
    const read = kind === 'answer' ? answer : report;
    jest.mocked(openSavedGeneratedReportReferences).mockImplementation(
      async () =>
        ({
          readSavedConversationAnswer: answer,
          readSavedVisitQuestionReference: report,
        }) as unknown as Awaited<
          ReturnType<typeof openSavedGeneratedReportReferences>
        >,
    );
    const load = async () => rows;
    await render(<SavedMemoryDetail memoryId="saved" load={load} />);
    const original = await screen.findByText(body);
    jest
      .mocked(witness.adapter.protectedDataAvailable)
      .mockResolvedValueOnce(null);
    await move('background');
    await move('active');
    expect(screen.getByText(body)).toBe(original);
    expect(read).toHaveBeenCalledTimes(1);
    await act(() => witness.set(false, true));
    // A lock notification keeps the same displayed body and reads nothing.
    expect(screen.getByText(body)).toBe(original);
    expect(read).toHaveBeenCalledTimes(1);
  },
);
