import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState, Dimensions } from 'react-native';
import type { MedicalDocumentSourceRecord } from '../../medicalDocuments/medicalDocumentImportService';
import { createNavigationController } from '../../navigation/navigationController';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import { notifyRecentSourceSaved } from '../../storage/recentSourceEvents';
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
jest.mock('../../medicalDocuments/MedicalDocumentThumbnailHost', () => ({
  MedicalDocumentThumbnailHost: jest.fn((props: Record<string, string>) => {
    const { View } = require('react-native');
    return <View testID={'synthetic-preview-' + props.sourceId} />;
  }),
}));

import { MedicalDocumentThumbnailHost } from '../../medicalDocuments/MedicalDocumentThumbnailHost';

const window = Dimensions.get('window');
const display = Dimensions.get('screen');
const phase = AppState.currentState;
const pdf = '31750000-0000-4000-8000-000000000001';
const jpg = '31750000-0000-4000-8000-000000000002';
const heic = '31750000-0000-4000-8000-000000000003';
const nextOwnerPhoto = '31750000-0000-4000-8000-000000000004';

function row(
  id: string,
  title: string,
  digit: string,
): MedicalDocumentSourceRecord {
  return {
    id,
    sourceKind: 'medical_document',
    ingestedAt: '2035-01-01T00:00:00Z',
    title,
    contentHash: `sha256:${digit.repeat(64)}`,
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  };
}

afterEach(() => {
  AppState.currentState = phase;
  Dimensions.set({ window, screen: display });
  jest.clearAllMocks();
});

test('synthetic JPG, HEIC and PDF previews keep their native owner across detail returns', async () => {
  AppState.currentState = 'active';
  const dimensions = { ...window, width: 390, scale: 2, fontScale: 1 };
  Dimensions.set({ window: dimensions, screen: dimensions });
  let rows = [
    row(pdf, 'Synthetic scan.pdf', 'a'),
    row(jpg, 'Synthetic photo.jpg', 'b'),
    row(heic, 'Synthetic photo.heic', 'c'),
  ];
  const props = recentRouteProps();
  const service = {
    ...props.documentImportService!,
    listDocuments: jest.fn(async () => rows),
    getDocument: jest.fn(async () => null),
  };
  const controller = createNavigationController<AppNavigationRoute>('root');
  const view = await renderRecords(controller, {
    ...props,
    documentImportService: service,
  });
  await fireEvent.press(
    screen.getByTestId('records-open-imported-medical-documents'),
  );
  await screen.findByText('Synthetic photo.heic');
  const scroll = () => screen.getByTestId('medical-document-library-scroll');
  // The scroll view reports its size again whenever a reload repaints rows.
  const measure = async (title: string) => {
    await screen.findByText(title);
    await fireEvent(scroll(), 'layout', {
      nativeEvent: { layout: { width: 390, height: 600 } },
    });
    await fireEvent(scroll(), 'contentSizeChange', 390, 548);
  };
  await measure('Synthetic photo.heic');
  const host = (id: string) => screen.queryByTestId('synthetic-preview-' + id);
  const hostProps = (id: string) =>
    jest
      .mocked(MedicalDocumentThumbnailHost)
      .mock.calls.filter(([value]) => value.sourceId === id)
      .at(-1)?.[0];

  // Every supported visible original mounts an exact native thumbnail.
  await waitFor(() => expect(host(jpg)).toBeVisible());
  expect(host(heic)).toBeVisible();
  expect(host(pdf)).toBeVisible();
  const owner = hostProps(jpg)?.ownerRevision;
  expect(owner).toEqual(expect.any(Number));
  expect(hostProps(heic)?.ownerRevision).toBe(owner);
  expect(hostProps(pdf)).toMatchObject({
    sourceId: pdf,
    expectedContentHash: `sha256:${'a'.repeat(64)}`,
    ownerRevision: owner,
  });
  const shown = { jpg: host(jpg), heic: host(heic), pdf: host(pdf) };
  const reads = service.listDocuments.mock.calls.length;

  // A single return and repeated round trips keep the same mounted host and
  // owner, so the native view keeps its image instead of being re-proved.
  for (let trip = 0; trip < 4; trip++) {
    await fireEvent.press(screen.getByTestId('medical-document-source-1'));
    await waitFor(() =>
      expect(controller.getSnapshot().currentRoute.name).toBe(
        'medical-document-detail',
      ),
    );
    await fireEvent.press(screen.getByTestId('navigation-back'));
    await waitFor(() =>
      expect(controller.getSnapshot().currentRoute.name).toBe(
        'medical-documents',
      ),
    );
    await waitFor(() => expect(hostProps(jpg)?.allowRead).toBe(true));
    expect(host(jpg)).toBe(shown.jpg);
    expect(host(heic)).toBe(shown.heic);
    expect(host(pdf)).toBe(shown.pdf);
    expect(hostProps(jpg)).toMatchObject({ ownerRevision: owner });
    expect(hostProps(heic)).toMatchObject({ ownerRevision: owner });
    expect(hostProps(pdf)).toMatchObject({ ownerRevision: owner });
  }
  expect(service.listDocuments).toHaveBeenCalledTimes(reads);

  // A changed original arrives with a new hash and a new native owner.
  rows = [rows[0]!, row(jpg, 'Synthetic photo.jpg', 'd'), rows[2]!];
  await act(() => notifyRecentSourceSaved());
  await measure('Synthetic photo.jpg');
  await waitFor(() =>
    expect(hostProps(jpg)?.expectedContentHash).toBe(
      `sha256:${'d'.repeat(64)}`,
    ),
  );
  await waitFor(() => expect(host(jpg)).toBeVisible());
  const changedOwner = hostProps(jpg)!.ownerRevision;
  expect(changedOwner).toBeGreaterThan(owner!);

  // A deleted original leaves no thumbnail.
  rows = rows.filter(value => value.id !== heic);
  await act(() => notifyLocalSourceDeleted('local', new Set([heic])));
  await measure('Synthetic photo.jpg');
  await waitFor(() => expect(host(heic)).toBeNull());
  await waitFor(() => expect(host(jpg)).toBeVisible());

  // An owner switch clears the previous owner's thumbnails entirely.
  rows = [row(nextOwnerPhoto, 'Synthetic other owner.heic', 'e')];
  await act(() => notifyLocalDataCleared());
  await measure('Synthetic other owner.heic');
  await waitFor(() => expect(host(nextOwnerPhoto)).toBeVisible());
  expect(host(jpg)).toBeNull();
  expect(host(pdf)).toBeNull();
  expect(hostProps(nextOwnerPhoto)!.ownerRevision).toBeGreaterThan(
    changedOwner,
  );
  await view.unmount();
}, 60_000);
