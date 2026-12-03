import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, DeviceEventEmitter } from 'react-native';
import {
  createManualHistoryRepository,
  createRecordRepository,
  runMigrations,
} from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { t } from '../../i18n';
import { notifyRecentSourceSaved } from '../../storage/recentSourceEvents';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { setupOverviewFirstUse } from './testSupport/overviewFirstUseFixture';

jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../ragConversation/conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: () => false,
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));
jest.mock('../../ragConversation/ConversationSessionsContext', () => ({
  ...jest.requireActual('../../ragConversation/ConversationSessionsContext'),
  useConversationSessions: jest.fn(),
}));
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('./OverviewMetrics', () => ({ OverviewMetrics: () => null }));

const title = t('overview.firstUse.title');
const example = t('overview.firstUse.visitExample');

test('confirmed empty Overview offers optional model settings, draft-only examples and the existing recording route', async () => {
  const f = await setupOverviewFirstUse();
  const ui = await render(f.dashboard());
  try {
    await screen.findByRole('header', { name: title });
    expect(
      screen
        .getAllByTestId(/^overview-(first-use|quick-actions|next-visit-panel)$/)
        .map(element => element.props.testID),
    ).toEqual([
      'overview-first-use',
      'overview-quick-actions',
      'overview-next-visit-panel',
    ]);
    await fireEvent.press(screen.getByTestId('ai-feature-select-provider'));
    expect(f.openModel).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: example }));
    const input = screen.getByTestId('rag-conversation-input');
    expect(input).toHaveProp('value', example);
    await fireEvent.changeText(input, '수정한 합성 질문');
    await fireEvent.press(
      screen.getByRole('button', { name: t('overview.firstUse.diaryExample') }),
    );
    expect(input).toHaveProp('value', '수정한 합성 질문');
    expect(f.send).not.toHaveBeenCalled();
    await fireEvent.press(
      screen.getByRole('button', { name: t('overview.firstUse.add') }),
    );
    expect(f.push).toHaveBeenCalledWith('recording');
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
    expect(f.send.mock.calls[0]?.[0]).toBe('수정한 합성 질문');
  } finally {
    await ui.unmount();
    f.dispose();
  }
});

test('loading, failed and revoked reads never publish empty; a retry and committed insert recheck actual SQLite', async () => {
  const f = await setupOverviewFirstUse();
  let fail!: (reason: Error) => void;
  jest.mocked(openLocalAgentMemoryDatabase).mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  const ui = await render(f.dashboard());
  try {
    expect(screen.getByText(t('overview.firstUse.loading'))).toBeVisible();
    expect(screen.queryByText(title)).toBeNull();
    await waitFor(() => expect(fail).toBeDefined());
    await act(() => fail(new Error('Synthetic database failure')));
    expect(screen.getByText(t('overview.firstUse.failed'))).toBeVisible();
    expect(screen.queryByText(title)).toBeNull();
    await fireEvent.press(
      screen.getByRole('button', { name: t('overview.firstUse.retry') }),
    );
    await screen.findByText(title);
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
    expect(screen.queryByTestId('overview-first-use')).toBeNull();
    expect(screen.queryByText(t('overview.firstUse.loading'))).toBeNull();
    await act(() => f.revoke());
    expect(screen.getByText(t('overview.firstUse.locked'))).toBeVisible();
    expect(screen.queryByText(title)).toBeNull();
  } finally {
    await ui.unmount();
    f.dispose();
  }
});

test('a read that finishes after access is revoked cannot show the empty guidance', async () => {
  const f = await setupOverviewFirstUse();
  let release!: () => void;
  jest.mocked(openLocalAgentMemoryDatabase).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = () => resolve(f.sqlite.database);
      }),
  );
  const ui = await render(f.dashboard());
  try {
    await waitFor(() => expect(release).toBeDefined());
    await act(() => f.revoke());
    await act(() => release());
    expect(screen.getByText(t('overview.firstUse.locked'))).toBeVisible();
    expect(screen.queryByText(title)).toBeNull();
    expect(f.send).not.toHaveBeenCalled();
  } finally {
    await ui.unmount();
    f.dispose();
  }
});

test('rechecks the captured database after the final native protection wait', async () => {
  const f = await setupOverviewFirstUse();
  const replacement = createHealthEvidenceTestDatabase();
  await runMigrations(replacement.database);
  await createManualHistoryRepository(replacement.database).create({
    kind: 'note',
    title: 'Synthetic health history',
    details: 'Synthetic health note',
    effectiveDate: { status: 'unknown' },
  });
  let release!: () => void;
  f.nativeAccess.mockResolvedValueOnce(true).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = () => resolve(true);
      }),
  );
  const ui = await render(f.dashboard());
  try {
    await waitFor(() => expect(release).toBeDefined());
    jest
      .mocked(openLocalAgentMemoryDatabase)
      .mockResolvedValue(replacement.database);
    jest
      .mocked(isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(owner => owner === replacement.database);
    await act(() => release());
    expect(screen.getByText(t('overview.firstUse.failed'))).toBeVisible();
    expect(screen.queryByText(title)).toBeNull();
    await fireEvent.press(
      screen.getByRole('button', { name: t('overview.firstUse.retry') }),
    );
    expect(screen.queryByText(t('overview.firstUse.loading'))).toBeNull();
    expect(screen.queryByText(t('overview.firstUse.failed'))).toBeNull();
    expect(screen.queryByText(title)).toBeNull();
  } finally {
    await ui.unmount();
    replacement.close();
    f.dispose();
  }
});

test('conversation preferences alone leave the saved health record inventory empty', async () => {
  const f = await setupOverviewFirstUse();
  const history = createManualHistoryRepository(f.sqlite.database, {
    createId: () => 'conversation-local-memory:synthetic-preference',
  });
  await history.create({
    kind: 'note',
    title: 'Prefer short answers',
    details: 'Synthetic conversation preference',
    effectiveDate: { status: 'unknown' },
  });
  expect(await history.listEvidence()).toEqual([]);
  const ui = await render(f.dashboard());
  try {
    expect(await screen.findByText(title)).toBeVisible();
  } finally {
    await ui.unmount();
    f.dispose();
  }
});

test('rereads foreground phase when the retained dashboard missed the active event', async () => {
  const f = await setupOverviewFirstUse();
  const ui = await render(f.dashboard());
  const setPhase = (phase: 'active' | 'background') => {
    AppState.currentState = phase;
    DeviceEventEmitter.emit('appStateDidChange', { app_state: phase });
  };
  try {
    await screen.findByText(title);
    await act(() => setPhase('background'));
    f.setVisible(false);
    await ui.rerender(f.dashboard());
    await act(() => setPhase('active'));
    f.setVisible(true);
    await ui.rerender(f.dashboard());
    expect(await screen.findByText(title)).toBeVisible();
  } finally {
    await ui.unmount();
    f.dispose();
  }
});
