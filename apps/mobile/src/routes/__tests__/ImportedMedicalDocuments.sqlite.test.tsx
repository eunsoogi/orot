import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState, DeviceEventEmitter } from 'react-native';
import { runMigrations } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import {
  fileId,
  name,
  photoId,
  seedImportedMedicalDocuments,
} from '../testSupport/importedMedicalDocumentsFixture';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { AppNavigationRoute } from '../appNavigationRoute';
import {
  recentRouteProps,
  renderRecords,
} from '../testSupport/recentRecordsRouteTestSupport';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

function protection(available: () => boolean) {
  type Listener = Parameters<
    NonNullable<ReturnType<typeof conversationExecutionNative>>['subscribe']
  >[0];
  const listeners = new Set<Listener>();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: async () => available(),
    currentPhase: () =>
      AppState.currentState === 'inactive'
        ? 'inactive'
        : AppState.currentState === 'background'
          ? 'background'
          : 'active',
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    begin: jest.fn(),
    end: jest.fn(),
    isActive: jest.fn(),
  });
  return (...args: Parameters<Listener>) => {
    for (const listener of listeners) listener(...args);
  };
}

const catalog = () => screen.getByTestId('medical-document-source-library');

test('My Materials lists real saved file and photo imports and opens each same-named source exactly', async () => {
  const prior = AppState.currentState;
  AppState.currentState = 'active';
  const f = openOpSqliteFileQueue();
  try {
    let unlocked = true;
    const emitProtection = protection(() => unlocked);
    await runMigrations(f.database);
    const { service, pick } = await seedImportedMedicalDocuments(f.database);
    const openDetail = jest.spyOn(service, 'getDocument');
    const inventory = jest.spyOn(service, 'listDocuments');
    const controller = createNavigationController<AppNavigationRoute>('root');
    const mounted = await renderRecords(controller, {
      ...recentRouteProps(),
      documentImportService: service,
    });
    await fireEvent.press(
      screen.getByTestId('records-open-imported-medical-documents'),
    );
    await screen.findByRole('header', { name: '가져온 의료 문서' });
    await waitFor(() =>
      expect(within(catalog()).queryAllByText(name)).toHaveLength(2),
    );
    expect(screen.queryByTestId('records-import-medical-document')).toBeNull();
    expect(screen.queryByText('Synthetic photo excerpt')).toBeNull();
    const initialInventoryReads = inventory.mock.calls.length;
    expect(initialInventoryReads).toBeGreaterThan(0);
    const phase = async (value: 'active' | 'inactive' | 'background') => {
      await act(() => {
        AppState.currentState = value;
        emitProtection(
          value === 'active' ? { kind: 'foreground' } : { kind: 'phase' },
        );
        DeviceEventEmitter.emit('appStateDidChange', { app_state: value });
      });
    };
    await phase('inactive');
    await phase('background');
    await phase('active');
    expect(screen.queryByTestId('medical-document-source-loading')).toBeNull();
    expect(within(catalog()).queryAllByText(name)).toHaveLength(2);
    expect(inventory).toHaveBeenCalledTimes(initialInventoryReads);
    for (const [index, id, excerpt] of [
      [0, photoId, 'Synthetic photo excerpt'],
      [1, fileId, 'Synthetic file excerpt'],
    ] as const) {
      await fireEvent.press(
        within(catalog()).getByTestId(`medical-document-source-${index}`),
      );
      expect(await screen.findByText(excerpt)).toBeTruthy();
      expect(openDetail).toHaveBeenLastCalledWith(id);
      expect(controller.getSnapshot().currentRoute.name).toBe(
        'medical-document-detail',
      );
      await fireEvent.press(screen.getByTestId('navigation-back'));
      await waitFor(() =>
        expect(within(catalog()).queryAllByText(name)).toHaveLength(2),
      );
      expect(controller.getSnapshot().currentRoute.name).toBe(
        'medical-documents',
      );
    }
    expect(pick.mock.calls).toEqual([['files'], ['photos']]);
    await phase('inactive');
    await phase('background');
    await act(() => {
      unlocked = false;
      emitProtection({ kind: 'protectedData', available: false });
    });
    expect(within(catalog()).queryAllByText(name)).toHaveLength(0);
    const readsBeforeDeniedReturn = inventory.mock.calls.length;
    await phase('active');
    expect(inventory).toHaveBeenCalledTimes(readsBeforeDeniedReturn);
    expect(within(catalog()).queryAllByText(name)).toHaveLength(0);
    expect(openDetail).toHaveBeenCalledTimes(2);
    await fireEvent.press(screen.getByTestId('navigation-back'));
    await waitFor(() =>
      expect(controller.getSnapshot().currentRoute.name).toBe('root'),
    );
    await mounted.unmount();
  } finally {
    AppState.currentState = prior;
    await f.close();
  }
});

test('shows unavailable, loading/retry, and a real empty inventory without triggering import', async () => {
  const prior = AppState.currentState;
  AppState.currentState = 'active';
  let allowed = false;
  try {
    protection(() => allowed);
    const props = recentRouteProps();
    const service = {
      ...props.documentImportService!,
      listDocuments: jest.fn(async () => []),
      selectDocument: jest.fn(),
    };
    const controller = createNavigationController<AppNavigationRoute>('root');
    const view = await renderRecords(controller, {
      ...props,
      documentImportService: service,
    });
    await fireEvent.press(
      screen.getByTestId('records-open-imported-medical-documents'),
    );
    const retry = await screen.findByTestId('medical-document-catalog-retry');
    expect(
      within(catalog()).queryByTestId('medical-document-source-empty-list'),
    ).toBeNull();
    allowed = true;
    let finish!: (rows: []) => void;
    service.listDocuments.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    );
    await fireEvent.press(retry);
    expect(
      within(catalog()).getByTestId('medical-document-source-loading'),
    ).toBeTruthy();
    await act(() => finish([]));
    expect(
      within(catalog()).getByTestId('medical-document-source-empty-list'),
    ).toBeTruthy();
    expect(service.selectDocument).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    AppState.currentState = prior;
  }
});

test('a denied protected tap retires the list without pushing an existing detail', async () => {
  const prior = AppState.currentState;
  AppState.currentState = 'active';
  let allowed = true;
  try {
    protection(() => allowed);
    const props = recentRouteProps();
    const getDocument = jest.fn(async () => null);
    const service = {
      ...props.documentImportService!,
      getDocument,
      listDocuments: jest.fn(async () => [
        {
          id: fileId,
          sourceKind: 'medical_document' as const,
          ingestedAt: '2035-01-01T00:00:00Z',
          title: name,
          provenance: { origin: 'imported' as const, sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' as const },
        },
      ]),
    };
    const controller = createNavigationController<AppNavigationRoute>('root');
    const view = await renderRecords(controller, {
      ...props,
      documentImportService: service,
    });
    await fireEvent.press(
      screen.getByTestId('records-open-imported-medical-documents'),
    );
    const button = await within(catalog()).findByRole('button', {
      name: /^Synthetic same name/,
    });
    allowed = false;
    await fireEvent.press(button);
    await screen.findByTestId('medical-document-catalog-retry');
    expect(
      within(catalog()).queryByRole('button', { name: /^Synthetic same name/ }),
    ).toBeNull();
    expect(controller.getSnapshot().currentRoute.name).toBe(
      'medical-documents',
    );
    expect(getDocument).not.toHaveBeenCalled();
    await view.unmount();
  } finally {
    AppState.currentState = prior;
  }
});
