import '../test-support/mocks/backupReady';
import '../test-support/mocks/conversationExecution';
import '../test-support/mocks/safeArea';
import '../src/routes/testSupport/activeSettingsSyncProtection';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, Alert, AppState } from 'react-native';
import App from '../App';
import {
  appRecordsForegroundFixture,
  mediaTitle,
  memoryId,
} from '../test-support/appRecordsForegroundFixture';
import { deleteAllDataKo } from '../src/i18n/deleteAllDataKo';
import { createAppointmentStore } from '../test-support/appointmentStore';
import { mockNativeModulePerTest } from '../test-support/installNativeModule';
import { pressAlertButton } from '../test-support/pressAlertButton';
import { getSharedBack } from '../test-support/requestSharedBack';
import { deferred } from '../test-support/deferred';
import { installNotificationDevice } from '../src/localDataClear/testSupport/notificationDevice';
import { conversationExecutionNative } from '../src/ragConversation/conversationExecutionNative';
import { recentTestExecution } from '../src/routes/testSupport/recentRecordsRouteTestSupport';

let mockDatabase: Awaited<
  ReturnType<typeof appRecordsForegroundFixture>
>['database'];
let mockRepository: Awaited<
  ReturnType<typeof appRecordsForegroundFixture>
>['repository'];
jest.mock('../src/storage/secureDatabase', () => ({
  ...jest.requireActual('../src/storage/secureDatabase'),
  openLocalAgentMemoryDatabase: async () => mockDatabase,
  isCurrentLocalAgentMemoryDatabase: (database: typeof mockDatabase) =>
    database === mockDatabase,
  openLocalStorage: async () => mockRepository,
}));
jest.mock('@op-engineering/op-sqlite', () =>
  require('../test-support/opSqliteMock').opSqliteMock('synthetic-library'),
);
jest.mock('../src/routes/recentSourceStorage', () => ({
  loadRecentSourceStorage: async () => require('../src/storage/secureDatabase'),
}));
jest.mock(
  '../src/healthkit/autoSyncLocal',
  () => require('../test-support/appRecordsForegroundAdapters').automaticSync,
);
jest.mock(
  '../src/storage/useLegacyMemoryMaintenance',
  () => require('../test-support/appRecordsForegroundAdapters').maintenance,
);
jest.mock('../src/generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: (before: undefined, options: unknown) =>
    require('../src/generatedReports/certifiedRecentMaterialPage').readProtectedRecentMaterialPage(
      { database: mockDatabase, isCurrent: () => true },
      before,
      options,
    ),
}));
const installRecorder = mockNativeModulePerTest('RecordingModule');
const installExecution = mockNativeModulePerTest('ConversationExecutionModule');

const tabs = ['overview', 'records', 'schedule', 'settings'];
const isDeletionText = (message: string) =>
  Object.values<string>(deleteAllDataKo).includes(message);
const status = () => screen.getByTestId('settings-delete-data-status');

/** The whole way from Settings, on a real database behind the app's guard. */
test.each([
  ['모든 데이터를 지웠어요.', []],
  // A reminder that iOS still holds is not done yet.
  [
    '데이터를 지웠어요. 일부 파일은 아직 정리 중이에요. 앱을 다시 열면 마저 지워요.',
    ['visit'],
  ],
] as const)(
  'deletes everything from Settings and says "%s"',
  async (doneText, failing) => {
    const { device, uninstall } = installNotificationDevice();
    failing.forEach(kind => device.failing.add(kind));
    const { db, database, repository } =
      await appRecordsForegroundFixture(false);
    mockDatabase = database;
    mockRepository = repository;
    const startingPhase = AppState.currentState;
    AppState.currentState = 'active';
    installExecution({
      addListener: jest.fn(),
      removeListeners: jest.fn(),
      protectedDataAvailable: async () => true,
    });
    jest.mocked(conversationExecutionNative).mockReturnValue({
      ...recentTestExecution,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => true,
      subscribe: () => () => {},
    });
    const filesHeld = deferred();
    let recorderStatus = 'recording';
    const removeLocalDataFiles = jest.fn(async () => {
      await filesHeld.promise;
      return [];
    });
    installRecorder({
      addListener: jest.fn(),
      removeListeners: jest.fn(),
      getState: async () => ({
        id: null,
        status: recorderStatus,
        durationMs: 0,
      }),
      removeLocalDataFiles,
    });
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const appointments = createAppointmentStore();
    const view = await render(
      <App loadAppointments={async () => appointments.repository} />,
    );
    const saved = async () =>
      (
        await database.execute(
          `SELECT (SELECT count(*) FROM source_records) AS records,
                (SELECT count(*) FROM agent_memory_records) AS memory`,
        )
      ).rows[0];
    try {
      await fireEvent.press(
        await screen.findByTestId('navigation-tab-records'),
      );
      await screen.findByText(mediaTitle);
      const before = await saved();
      await fireEvent.press(screen.getByTestId('navigation-tab-settings'));
      await fireEvent.press(
        await screen.findByTestId('settings-open-delete-data'),
      );
      expect(
        await screen.findByTestId('settings-delete-data-title'),
      ).toHaveTextContent('모든 데이터 지우기');
      for (const text of [
        '지워지는 것',
        '건강 기록, 직접 입력한 이력, 녹음과 전사, 문서, 식단과 사진, 대화, 기억, AI 결과',
        '남는 것',
        '설정, 동의, AI 서비스 로그인',
        'iCloud 백업은 지워지지 않아요. 백업을 복원하면 지운 기록이 돌아와요.',
        '건강 앱과 캘린더 가져오기는 꺼져요. 다시 켜면 처음부터 가져와요.',
      ])
        expect(screen.getByText(text)).toBeOnTheScreen();

      const ask = () =>
        fireEvent.press(screen.getByTestId('settings-delete-data-confirm'));
      await ask();
      expect(alert).toHaveBeenCalledTimes(1);
      expect(alert).toHaveBeenLastCalledWith(
        '모든 데이터를 지울까요?',
        '지운 뒤에는 되돌릴 수 없어요.',
        [
          { text: '취소', style: 'cancel' },
          {
            text: '모두 지우기',
            style: 'destructive',
            onPress: expect.any(Function),
          },
        ],
      );
      // Cancelling has no handler, so nothing can have run.
      expect(await saved()).toEqual(before);

      await pressAlertButton(alert, 1);
      await waitFor(() =>
        expect(status()).toHaveTextContent(
          '녹음 중에는 지울 수 없어요. 녹음을 마친 뒤 다시 시도해 주세요.',
        ),
      );
      expect(await saved()).toEqual(before);

      recorderStatus = 'idle';
      await ask();
      await pressAlertButton(alert, 1);
      await waitFor(() =>
        expect(removeLocalDataFiles).toHaveBeenCalledTimes(1),
      );
      expect(status()).toHaveTextContent('지우는 중이에요.');
      expect(getSharedBack().enabled).toBe(false);
      await act(async () => filesHeld.resolve());
      await waitFor(() => expect(status()).toHaveTextContent(doneText));
      expect(screen.queryByTestId('settings-delete-data-confirm')).toBeNull();
      // The whole app was mounted anew in between; each result is said once.
      expect(
        announce.mock.calls.map(([message]) => message).filter(isDeletionText),
      ).toEqual([
        '지우는 중이에요.',
        '녹음 중에는 지울 수 없어요. 녹음을 마친 뒤 다시 시도해 주세요.',
        '지우는 중이에요.',
        doneText,
      ]);
      expect(getSharedBack().enabled).toBe(true);
      expect(await saved()).toEqual({ records: 0, memory: 0 });

      const everywhere = { includeHiddenElements: true };
      await fireEvent.press(getSharedBack().node);
      for (const tab of tabs) {
        const button = screen.queryByTestId(`navigation-tab-${tab}`);
        if (button) await fireEvent.press(button);
        expect(screen.queryByText(mediaTitle, everywhere)).toBeNull();
        expect(
          screen.queryByTestId(
            `records-recent-source-memory:agent:${memoryId}`,
            everywhere,
          ),
        ).toBeNull();
      }
    } finally {
      await view.unmount();
      alert.mockRestore();
      announce.mockRestore();
      uninstall();
      AppState.currentState = startingPhase;
      await db.close();
    }
  },
);
