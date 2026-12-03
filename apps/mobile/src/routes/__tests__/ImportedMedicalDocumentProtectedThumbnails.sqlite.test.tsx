import { StackActions, useNavigation } from '@react-navigation/native';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState, Dimensions, NativeModules, Pressable } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { prepareMedicalDocumentThumbnailScope } from '../../medicalDocuments/medicalDocumentThumbnailOwnership';
import type { MedicalDocumentSourceRecord } from '../../medicalDocuments/medicalDocumentImportService';
import { medicalDocumentNativeBridge } from '../../medicalDocuments/medicalDocumentNativeBridge';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../appNavigationRoute';
import {
  holdMedicalCatalogOwnership,
  photoId,
  protection,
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
jest.mock('../../medicalDocuments/MedicalDocumentThumbnailHost', () => ({
  MedicalDocumentThumbnailHost: jest.fn((props: Record<string, string>) => {
    const { View } = require('react-native');
    return <View testID={'synthetic-preview-' + props.sourceId} />;
  }),
}));

import { MedicalDocumentThumbnailHost } from '../../medicalDocuments/MedicalDocumentThumbnailHost';
import { captureOverviewAppState } from '../overview/testSupport/overviewHeartForegroundFixture';

const window = Dimensions.get('window');
const display = Dimensions.get('screen');
const priorBridge = NativeModules.ConversationExecutionModule;
const phase = AppState.currentState;
const firstGeneration = '11223344-0000-4000-8000-000000000001';
const secondGeneration = '11223344-0000-4000-8000-000000000002';
const fartherPhoto = '33553355-0000-4000-8000-000000000001';
const photoTitle = 'Synthetic selected original.jpeg';

function NativeDetailBack() {
  const navigation = useNavigation();
  return (
    <Pressable
      testID="native-photo-grid-detail-back"
      onPress={() => navigation.dispatch(StackActions.pop())}
    />
  );
}

afterEach(() => {
  AppState.currentState = phase;
  NativeModules.ConversationExecutionModule = priorBridge;
  Dimensions.set({ window, screen: display });
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

test('only exact visible saved photo owners issue native views and Back reproofs the retained scroller', async () => {
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const dimensions = { ...window, width: 390, scale: 2, fontScale: 1 };
  Dimensions.set({ window: dimensions, screen: dimensions });
  let generation = firstGeneration;
  let unlocked: boolean | null = true;
  const emit = protection(() => unlocked);
  const witness = jest.fn(async () => (unlocked ? generation : null));
  NativeModules.ConversationExecutionModule = {
    encounterProtectedDataGeneration: witness,
  };
  const originalRead = jest
    .spyOn(medicalDocumentNativeBridge, 'loadOriginalPhoto')
    .mockRejectedValue(new Error('Fixture has metadata only.'));
  const db = openOpSqliteFileQueue();
  try {
    await runMigrations(db.database);
    const { service } = await seedImportedMedicalDocuments(db.database);
    const records = createRecordRepository(db.database);
    const old = await records.sourceRecords.get(photoId);
    if (old?.sourceKind !== 'medical_document')
      throw new Error('Missing real synthetic persisted source');
    await records.put('source_record', { ...old, title: photoTitle });
    for (let i = 0; i < 5; i++)
      await records.put('source_record', {
        ...old,
        id: `55000000-0000-4000-8000-00000000000${i}`,
        title: `Synthetic row ${i}.pdf`,
        contentHash: `sha256:${i.toString(16).repeat(64)}`,
        ingestedAt: `2034-12-0${i + 1}T00:00:00Z`,
      });
    await records.put('source_record', {
      ...old,
      id: fartherPhoto,
      title: 'Synthetic lower original.png',
      contentHash: 'sha256:' + 'e'.repeat(64),
      ingestedAt: '2034-01-01T00:00:00Z',
    });
    const navigator = createNavigationController<AppNavigationRoute>('root');
    const gate = holdMedicalCatalogOwnership();
    const view = await renderRecords(
      navigator,
      { ...recentRouteProps(), documentImportService: service },
      false,
      undefined,
      route =>
        route === 'medical-document-detail' ? <NativeDetailBack /> : null,
      gate.bind,
    );
    await fireEvent.press(
      screen.getByTestId('records-open-imported-medical-documents'),
    );
    await screen.findByText(photoTitle);
    const scroll = () => screen.getByTestId('medical-document-library-scroll');
    const grid = () => screen.getByTestId('medical-document-catalog-grid');
    const measureScroll = async () => {
      await fireEvent(scroll(), 'layout', {
        nativeEvent: { layout: { width: 390, height: 160 } },
      });
      await fireEvent(scroll(), 'contentSizeChange', 390, 548);
    };
    const position = (y: number) =>
      fireEvent.scroll(scroll(), {
        nativeEvent: { contentOffset: { x: 0, y } },
      });
    expect(screen.queryAllByTestId(/synthetic-preview-/u)).toHaveLength(0);
    await measureScroll();
    const host = (id: string) =>
      screen.queryByTestId('synthetic-preview-' + id);
    await waitFor(() => expect(host(photoId)).toBeVisible());
    expect(host(fartherPhoto)).toBeNull();
    expect(
      jest.mocked(MedicalDocumentThumbnailHost).mock.lastCall?.[0],
    ).toMatchObject({
      sourceId: photoId,
      expectedContentHash: old.contentHash,
      protectionGeneration: firstGeneration,
      ownerRevision: expect.any(Number),
    });
    const firstRevision = jest.mocked(MedicalDocumentThumbnailHost).mock
      .lastCall?.[0].ownerRevision;
    const firstHost = host(photoId);
    await act(() => app.move('inactive'));
    await act(() => app.move('background'));
    expect(host(photoId)).toBe(firstHost);
    expect(
      jest.mocked(MedicalDocumentThumbnailHost).mock.lastCall?.[0],
    ).toMatchObject({
      ownerRevision: firstRevision,
      allowRead: false,
    });
    unlocked = null;
    await act(() => app.move('active'));
    expect(host(photoId)).toBe(firstHost);
    expect(
      jest.mocked(MedicalDocumentThumbnailHost).mock.lastCall?.[0],
    ).toMatchObject({ ownerRevision: firstRevision, allowRead: false });
    await act(() => app.move('inactive'));
    unlocked = true;
    await act(() => app.move('active'));
    expect(host(photoId)).toBe(firstHost);
    expect(
      jest.mocked(MedicalDocumentThumbnailHost).mock.lastCall?.[0],
    ).toMatchObject({
      ownerRevision: firstRevision,
      allowRead: true,
    });
    expect(originalRead).not.toHaveBeenCalled();
    await position(150);
    expect(host(photoId)).toBeVisible();
    await position(378);
    expect(host(photoId)).toBeNull();
    expect(host(fartherPhoto)).toBeVisible();
    expect(originalRead).not.toHaveBeenCalled();
    await fireEvent.press(
      within(grid()).getByRole('button', { name: /Synthetic lower original/ }),
    );
    await waitFor(() =>
      expect(navigator.getSnapshot().currentRoute.name).toBe(
        'medical-document-detail',
      ),
    );
    expect(screen.queryAllByTestId(/synthetic-preview-/u)).toHaveLength(0);
    generation = secondGeneration;
    gate.hold();
    const beforeReproof = witness.mock.calls.length;
    await fireEvent.press(screen.getByTestId('native-photo-grid-detail-back'));
    await screen.findByText(photoTitle);
    const parked = within(grid()).getByRole('button', {
      name: /Synthetic lower original/,
    });
    expect(parked).toBeDisabled();
    expect(witness).toHaveBeenCalledTimes(beforeReproof);
    expect(screen.queryAllByTestId(/synthetic-preview-/u)).toHaveLength(0);
    await act(() => gate.release());
    await waitFor(() => expect(host(fartherPhoto)).toBeVisible());
    expect(host(photoId)).toBeNull();
    const renewed = jest.mocked(MedicalDocumentThumbnailHost).mock
      .lastCall?.[0];
    expect(renewed?.ownerRevision).toBeGreaterThan(firstRevision ?? 0);
    expect(renewed?.protectionGeneration).toBe(secondGeneration);
    unlocked = false;
    await act(() => emit({ kind: 'protectedData', available: false }));
    expect(screen.queryAllByTestId(/synthetic-preview-/u)).toHaveLength(0);
    await view.unmount();
  } finally {
    await db.close();
  }
});

test('a late native generation cannot re-admit a retired visible catalog', async () => {
  const exact: MedicalDocumentSourceRecord = {
    id: photoId,
    sourceKind: 'medical_document',
    title: 'Synthetic photo.png',
    contentHash: 'sha256:' + 'b'.repeat(64),
    ingestedAt: '2035-01-01T00:00:00Z',
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  };
  let finish!: (value: string) => void;
  const read = jest.fn(
    () =>
      new Promise<string>(resolve => {
        finish = resolve;
      }),
  );
  NativeModules.ConversationExecutionModule = {
    encounterProtectedDataGeneration: read,
  };
  let current = true;
  const pending = prepareMedicalDocumentThumbnailScope([exact], () => current);
  current = false;
  finish(firstGeneration);
  await expect(pending).resolves.toBeUndefined();
  read.mockResolvedValue(secondGeneration);
  current = true;
  const fresh = await prepareMedicalDocumentThumbnailScope(
    [exact],
    () => current,
  );
  expect(fresh?.admits(exact)).toBe(true);
  expect(fresh?.admits({ ...exact })).toBe(false);
  current = false;
  expect(fresh?.admits(exact)).toBe(false);
});
