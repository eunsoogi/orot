import './testSupport/mockOverviewDashboard';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { appointment } from '../../aiFeatures/integration/testSupport/visitQuestionsRetentionFixtures';
import { createRecordRepository } from '@orot/storage';
import { notifyRecentSourceSaved } from '../../storage/recentSourceEvents';
// This suite verifies real section ordering, including the routed visit slot.
jest.dontMock('./OverviewMetrics');
const { setupOverviewDashboard } =
  require('./testSupport/overviewDashboardFixture') as typeof import('./testSupport/overviewDashboardFixture');

// Copy from the removed empty-records card. Overview must not show any of it,
// including the record-presence loading and failure states and the inline
// model selector, whether or not records are saved.
const retiredCardText = [
  '아직 앱에 저장된 건강 기록이 없어요',
  '기록 추가',
  '문서·사진 가져오기',
  '진료 녹음',
  '진료 전에 어떤 내용을 정리하면 좋을까요?',
  '건강 일지에는 어떤 내용을 적으면 좋을까요?',
  '저장된 건강 기록 확인 중',
  '저장된 건강 기록을 확인하지 못했어요.',
  '건강 기록 다시 확인',
];

function expectNoEmptyRecordsCard() {
  expect(screen.queryByTestId('overview-first-use')).toBeNull();
  expect(screen.queryByTestId('ai-feature-select-provider')).toBeNull();
  for (const text of retiredCardText)
    expect(screen.queryByText(text)).toBeNull();
}

function expectRecordIndependentSections() {
  expect(
    screen
      .getAllByTestId(
        /^overview-(recent-changes-section|next-visit-panel|health-overview-section)$/,
      )
      .map(element => element.props.testID),
  ).toEqual([
    'overview-recent-changes-section',
    'overview-next-visit-panel',
    'overview-health-overview-section',
  ]);
}

test('an empty record inventory renders Overview sections without the empty-records card', async () => {
  const f = await setupOverviewDashboard();
  const ui = await render(f.dashboard());
  try {
    await screen.findByRole('header', { name: '한눈에' });
    expectNoEmptyRecordsCard();
    expectRecordIndependentSections();
    expect(
      screen.getByText('예정된 진료가 없어요. 일정을 확인해 보세요.'),
    ).toBeVisible();
    // The composer stays usable and Send remains the only dispatch.
    const input = screen.getByTestId('rag-conversation-input');
    await fireEvent.changeText(input, '합성 질문');
    expect(f.send).not.toHaveBeenCalled();
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
    expect(f.send.mock.calls[0]?.[0]).toBe('합성 질문');
    expect(f.push).not.toHaveBeenCalled();
  } finally {
    await ui.unmount();
    f.dispose();
  }
});

test('saving a record or losing protected data keeps the same Overview layout', async () => {
  const f = await setupOverviewDashboard();
  const ui = await render(f.dashboard());
  try {
    await screen.findByRole('header', { name: '한눈에' });
    await createRecordRepository(f.sqlite.database).put('source_record', {
      id: 'synthetic-record',
      sourceKind: 'audio_recording',
      ingestedAt: '2026-11-22T09:31:00.000Z',
      recordedAt: '2026-11-22T09:31:00.000Z',
      effectiveAt: '2026-11-22T09:31:00.000Z',
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    });
    await act(() => notifyRecentSourceSaved());
    expectNoEmptyRecordsCard();
    expectRecordIndependentSections();
    await act(() => f.revoke());
    expectNoEmptyRecordsCard();
    expectRecordIndependentSections();
    expect(
      screen.queryByText(
        '건강 기록에 접근할 수 없어요. 기기 잠금을 해제한 뒤 다시 확인해 주세요.',
      ),
    ).toBeNull();
  } finally {
    await ui.unmount();
    f.dispose();
  }
});

test('a visit update and foreground return keep the draft, but only the current home can open the schedule', async () => {
  const f = await setupOverviewDashboard();
  const ui = await render(f.dashboard());
  try {
    const input = screen.getByTestId('rag-conversation-input');
    await fireEvent.changeText(input, '합성 임시 질문');
    await ui.rerender(f.dashboard(appointment));
    const visit = screen.getByText(appointment.calendarEventSnapshot.title);
    expectRecordIndependentSections();
    expect(screen.queryByTestId('overview-open-schedule')).toBeNull();
    await act(() => f.move('background'));
    await act(() => f.move('active'));
    expect(screen.getByText(appointment.calendarEventSnapshot.title)).toBe(
      visit,
    );
    await ui.rerender(f.dashboard(null));
    expect(
      screen.queryByText(appointment.calendarEventSnapshot.title),
    ).toBeNull();
    expectRecordIndependentSections();
    expect(screen.getByTestId('rag-conversation-input')).toBe(input);
    expect(input).toHaveDisplayValue('합성 임시 질문');
    expect(f.send).not.toHaveBeenCalled();

    // A late press can arrive between losing ownership and the tab repaint.
    const schedule = screen.getByTestId('overview-open-schedule');
    f.isCurrent.mockReturnValue(false);
    await fireEvent.press(schedule);
    expect(f.push).not.toHaveBeenCalled();
    f.isCurrent.mockReturnValue(true);
    await fireEvent.press(schedule);
    expect(f.push).toHaveBeenCalledTimes(1);
    expect(f.push).toHaveBeenCalledWith('schedule');
  } finally {
    await ui.unmount();
    f.dispose();
  }
});
