import '../../../test-support/mocks/conversationExecution';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import {
  Alert,
  Appearance,
  AppState,
  Dimensions,
  Platform,
} from 'react-native';
import type { MedicalDocumentSourceRecord } from '../../medicalDocuments/medicalDocumentImportService';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { MedicalDocumentDestination } from '../MedicalDocumentDestination';
import { recentRouteProps } from '../testSupport/recentRecordsRouteTestSupport';

const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');
const originalAppState = AppState.currentState;

const syntheticDocuments: MedicalDocumentSourceRecord[] = [
  {
    id: 'synthetic-doc-1',
    sourceKind: 'medical_document',
    title: 'Synthetic checkup.pdf',
    ingestedAt: '2035-01-01T00:00:00Z',
    contentHash: 'sha256:' + 'a'.repeat(64),
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  },
  {
    id: 'synthetic-doc-2',
    sourceKind: 'medical_document',
    title: 'Synthetic photo.jpeg',
    ingestedAt: '2035-01-02T00:00:00Z',
    contentHash: 'sha256:' + 'b'.repeat(64),
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  },
];

beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: async () => true,
    currentPhase: () => 'active',
    subscribe: () => () => undefined,
    begin: jest.fn(),
    end: jest.fn(),
    isActive: jest.fn(),
  });
});

afterEach(() => {
  AppState.currentState = originalAppState;
  Dimensions.set({ window: originalWindow, screen: originalScreen });
  jest.restoreAllMocks();
});

test.each([
  ['compact', 390, 1, 'light'],
  ['expanded', 990, 1, 'dark'],
  ['large-text', 390, 2, 'dark'],
] as const)(
  'reveals delete-only swipe action without deleting on swipe alone (%s)',
  async (_mode, width, fontScale, scheme) => {
    const platform = jest.replaceProperty(Platform, 'OS', 'ios');
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue(scheme);
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const viewport = { ...originalWindow, width, fontScale };
    Dimensions.set({ window: viewport, screen: viewport });
    const openDocument = jest.fn();
    const deleteDocument = jest.fn(async () => ({ cleanupPending: false }));
    const service = {
      ...recentRouteProps().documentImportService!,
      listDocuments: jest.fn(async () => syntheticDocuments),
    };
    try {
      await render(
        <MedicalDocumentDestination
          catalog
          active
          service={service}
          openDocument={openDocument}
          deleteDocument={deleteDocument}
          onBack={async () => true}
        />,
      );
      const grid = await screen.findByTestId('medical-document-catalog-grid');
      const swipe1 = within(grid).getByTestId(
        'medical-document-swipe-synthetic-doc-1',
      );
      const swipe2 = within(grid).getByTestId(
        'medical-document-swipe-synthetic-doc-2',
      );

      // Only Delete is exposed; never a generic share/export tile.
      expect(swipe1.props.materialActions).toEqual([
        {
          caption: '삭제',
          label: '기록 삭제',
          symbol: 'trash',
          tone: 'destructive',
          testID: 'medical-document-delete-synthetic-doc-1',
        },
      ]);
      expect(swipe1.props.materialRevealed).toBe(false);

      // Swiping alone reveals the tile without confirming or deleting.
      await fireEvent(swipe1, 'materialSwipeReveal', {
        nativeEvent: { revealed: true },
      });
      expect(
        screen.getByTestId('medical-document-swipe-synthetic-doc-1').props
          .materialRevealed,
      ).toBe(true);
      expect(alertSpy).not.toHaveBeenCalled();
      expect(deleteDocument).not.toHaveBeenCalled();
      expect(openDocument).not.toHaveBeenCalled();

      // Revealing a second item closes the first.
      await fireEvent(swipe2, 'materialSwipeReveal', {
        nativeEvent: { revealed: true },
      });
      expect(
        screen.getByTestId('medical-document-swipe-synthetic-doc-1').props
          .materialRevealed,
      ).toBe(false);
      expect(
        screen.getByTestId('medical-document-swipe-synthetic-doc-2').props
          .materialRevealed,
      ).toBe(true);

      // Explicit tap opens destructive confirmation; cancel keeps the document.
      await fireEvent(swipe2, 'materialSwipeAction', {
        nativeEvent: {
          index: 0,
          actionID: 'medical-document-delete-synthetic-doc-2',
        },
      });
      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(deleteDocument).not.toHaveBeenCalled();
      const cancelButtons = alertSpy.mock.calls[0]?.[2];
      await act(async () => {
        cancelButtons?.[0]?.onPress?.();
      });
      expect(deleteDocument).not.toHaveBeenCalled();

      // Explicit tap + destructive confirm deletes the exact tapped document.
      await fireEvent(swipe2, 'materialSwipeAction', {
        nativeEvent: {
          index: 0,
          actionID: 'medical-document-delete-synthetic-doc-2',
        },
      });
      const confirmButtons = alertSpy.mock.calls[1]?.[2];
      await act(async () => {
        confirmButtons?.[1]?.onPress?.();
      });
      expect(deleteDocument).toHaveBeenCalledTimes(1);
      expect(deleteDocument.mock.calls[0]?.[0].document).toBe(
        syntheticDocuments[1],
      );
      expect(
        screen.queryByTestId('medical-document-swipe-synthetic-doc-2'),
      ).toBeNull();
      expect(
        screen.getByTestId('medical-document-swipe-synthetic-doc-1'),
      ).toBeTruthy();

      // Tapping the remaining tile still opens detail navigation.
      await fireEvent.press(screen.getByTestId('medical-document-source-0'));
      expect(openDocument).toHaveBeenCalledWith('synthetic-doc-1');
    } finally {
      platform.restore();
    }
  },
);

test('preserves displayed documents across AppState return and aborts unconfirmed delete on background', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  const listeners = new Set<(state: typeof AppState.currentState) => void>();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_type, handler) => {
      listeners.add(handler);
      return { remove: () => listeners.delete(handler) };
    });
  const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const deleteDocument = jest.fn(async () => ({ cleanupPending: false }));
  let current = true;
  const routeListeners = new Set<() => void>();
  const ownership: NavigationRouteOwnership = {
    isCurrent: () => current,
    isRetained: () => current,
    subscribe: listener => {
      routeListeners.add(listener);
      return () => routeListeners.delete(listener);
    },
  };
  const service = {
    ...recentRouteProps().documentImportService!,
    listDocuments: jest.fn(async () => syntheticDocuments),
  };
  try {
    await render(
      <MedicalDocumentDestination
        catalog
        active
        ownership={ownership}
        service={service}
        openDocument={jest.fn()}
        deleteDocument={deleteDocument}
        onBack={async () => true}
      />,
    );
    const swipe = await screen.findByTestId(
      'medical-document-swipe-synthetic-doc-1',
    );
    await fireEvent(swipe, 'materialSwipeAction', {
      nativeEvent: {
        index: 0,
        actionID: 'medical-document-delete-synthetic-doc-1',
      },
    });
    expect(alertSpy).toHaveBeenCalledTimes(1);

    // Leaving foreground aborts the open prompt while keeping settled rows visible.
    await act(async () => {
      AppState.currentState = 'background';
      listeners.forEach(fn => fn('background'));
    });
    expect(
      screen.getByTestId('medical-document-swipe-synthetic-doc-1'),
    ).toBeTruthy();

    // Returning to active keeps the settled list without re-reading or running the aborted confirm.
    await act(async () => {
      AppState.currentState = 'active';
      listeners.forEach(fn => fn('active'));
    });
    const staleConfirm = alertSpy.mock.calls[0]?.[2]?.[1];
    await act(async () => {
      staleConfirm?.onPress?.();
    });
    expect(deleteDocument).not.toHaveBeenCalled();
    expect(service.listDocuments).toHaveBeenCalledTimes(1);
    expect(
      screen.getByTestId('medical-document-swipe-synthetic-doc-1'),
    ).toBeTruthy();

    // Revoking ownership blocks deletion.
    current = false;
    await act(async () => {
      routeListeners.forEach(fn => fn());
    });
    expect(deleteDocument).not.toHaveBeenCalled();
  } finally {
    platform.restore();
  }
});
