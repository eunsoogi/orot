import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { runMigrations } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { createMedicalDocumentDeletion } from '../../medicalDocuments/medicalDocumentDeletion';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../appNavigationRoute';
import {
  fileId,
  name,
  photoId,
  protection,
  holdMedicalCatalogOwnership,
  seedImportedMedicalDocuments,
} from '../testSupport/importedMedicalDocumentsFixture';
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

test('catalog re-entry cannot revive an old tap or a genuinely deleted source', async () => {
  const prior = AppState.currentState;
  AppState.currentState = 'active';
  const fixture = openOpSqliteFileQueue();
  try {
    let pendingProbe: Promise<boolean> | undefined;
    protection(() => {
      const probe = pendingProbe;
      pendingProbe = undefined;
      return probe ?? true;
    });
    await runMigrations(fixture.database);
    const { service, repository } = await seedImportedMedicalDocuments(
      fixture.database,
    );
    const get = jest.spyOn(service, 'getDocument');
    const list = jest.spyOn(service, 'listDocuments');
    const gate = holdMedicalCatalogOwnership();
    const controller = createNavigationController<AppNavigationRoute>('root');
    const mounted = await renderRecords(
      controller,
      { ...recentRouteProps(), documentImportService: service },
      false,
      undefined,
      undefined,
      gate.bind,
    );
    await fireEvent.press(
      screen.getByTestId('records-open-imported-medical-documents'),
    );
    const photo = await screen.findByTestId('medical-document-source-0');
    const initialReads = list.mock.calls.length;
    let releaseTap = () => {};
    pendingProbe = new Promise<boolean>(done => {
      releaseTap = () => done(true);
    });
    await fireEvent.press(photo);
    await act(() => gate.hold());
    await act(() => gate.release());
    await screen.findByTestId('medical-document-source-0');
    await act(releaseTap);
    expect(get).not.toHaveBeenCalled();
    expect(list).toHaveBeenCalledTimes(initialReads);

    await fireEvent.press(screen.getByTestId('medical-document-source-0'));
    await screen.findByText('Synthetic photo excerpt');
    expect(get).toHaveBeenCalledWith(photoId);
    const remove = createMedicalDocumentDeletion({
      repository: async () => repository,
      files: {
        stage: jest.fn(),
        commit: jest.fn(),
        restore: jest.fn(),
        reconcile: jest.fn(),
        ensureOriginal: jest.fn(),
        discard: jest.fn(),
      },
      removeSource: async id => {
        const sourceDeleted = await repository.sourceRecords.delete(id);
        // Use the same stock notification emitted by the source cascade.
        if (sourceDeleted) notifyLocalSourceDeleted('local', new Set([id]));
        return { sourceDeleted };
      },
    });
    await act(async () => {
      await remove(fileId);
    });
    const beforeBack = list.mock.calls.length;
    await fireEvent.press(screen.getByTestId('navigation-back'));
    await waitFor(() =>
      expect(list.mock.calls.length).toBeGreaterThan(beforeBack),
    );
    await screen.findByTestId('medical-document-source-0');
    expect(screen.queryByTestId('medical-document-source-1')).toBeNull();
    await mounted.unmount();
  } finally {
    AppState.currentState = prior;
    await fixture.close();
  }
});

const catalog = () => screen.getByTestId('medical-document-source-library');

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
