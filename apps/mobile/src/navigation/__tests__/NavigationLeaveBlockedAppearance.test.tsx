import '../../../test-support/mocks/bottomSafeArea';
import { act, render, screen } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import type { MedicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import { useMedicalDocumentImport } from '../../medicalDocuments/useMedicalDocumentImport';
import { useRecordingNavigationLeaveState } from '../../recording/useRecordingNavigationLeaveState';
import type { NavigationSurfaceProps } from '../NavigationActionBar';
import { createNavigationController } from '../navigationController';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import type { NavigationRootTabs } from '../rootTabs';

type Look = 'available' | 'paused' | 'blocked';
type Payload = { id: string; disabled?: boolean; paused?: boolean };

/** Every payload that reached a surface, so a muted look cannot hide in one frame. */
let frames: Record<string, Look>[] = [];

function look({ disabled, paused }: Payload): Look {
  return disabled ? (paused ? 'paused' : 'blocked') : 'available';
}

function RecordingSurface({ actions = [], children }: NavigationSurfaceProps) {
  frames.push(
    Object.fromEntries(actions.map(action => [action.id, look(action)])),
  );
  return <View>{children}</View>;
}

const latest = () => frames.at(-1)!;
const seen = () => new Set(frames.flatMap(frame => Object.values(frame)));
const everyTab = (value: Look) => ({
  'tab-overview': value,
  'tab-diet': value,
  'tab-records': value,
  'tab-settings': value,
});
const rootTabs: NavigationRootTabs = {
  activeTab: 'records',
  onSelect: jest.fn(),
};
const document = {
  id: 'synthetic-photo',
  displayName: 'photo.jpg',
  contentHash: `sha256:${'a'.repeat(64)}` as const,
  sections: [{ id: 's', text: 'Synthetic', startOffset: 0, endOffset: 9 }],
};

let documents: ReturnType<typeof useMedicalDocumentImport>;
const service: MedicalDocumentImportService = {
  listDocuments: jest.fn().mockResolvedValue([]),
  getDocument: jest.fn(),
  selectDocument: jest.fn().mockResolvedValue(document),
  saveDocument: jest.fn(),
  discardDocument: jest.fn().mockResolvedValue(undefined),
};

function RecordsScreen() {
  documents = useMedicalDocumentImport(service);
  return null;
}

type RecordingState = { stateReady: boolean; sourceRetryPending: boolean };

function RecordingScreen({ stateReady, sourceRetryPending }: RecordingState) {
  useRecordingNavigationLeaveState({
    status: 'idle',
    stateReady,
    busy: false,
    sourceRetryPending,
    stopRecording: async () => undefined,
  });
  return null;
}

const ready = { stateReady: true, sourceRetryPending: false };

async function renderRoutes(initial: RecordingState = ready) {
  const controller = createNavigationController<'records' | 'recording'>(
    'records',
  );
  const tree = (recording: RecordingState) => (
    <NavigationRouteAdapter
      controller={controller}
      rootTabs={route => (route.name === 'records' ? rootTabs : undefined)}
      surface={RecordingSurface}
    >
      {({ route }) =>
        route.name === 'records' ? (
          <RecordsScreen />
        ) : (
          <RecordingScreen {...recording} />
        )
      }
    </NavigationRouteAdapter>
  );
  const view = await render(tree(initial));
  const update = async (state: RecordingState) => view.rerender(tree(state));
  return { controller, update };
}

const opacity = (testID: string) =>
  StyleSheet.flatten(
    screen.getByTestId(testID, { includeHiddenElements: true }).props.style,
  ).opacity ?? 1;

beforeEach(() => {
  frames = [];
});

test('a document waiting for review mutes every root tab until it is discarded', async () => {
  await renderRoutes();
  expect(latest()).toEqual(everyTab('available'));
  await act(() => documents.selectMedicalDocument('photos'));
  expect(latest()).toEqual(everyTab('blocked'));
  for (const tab of ['overview', 'diet', 'records', 'settings']) {
    const button = screen.getByTestId(`navigation-tab-${tab}`);
    expect(button.props.accessibilityState).toEqual({
      disabled: true,
      selected: tab === 'records',
    });
    expect(opacity(`navigation-tab-${tab}`)).toBeLessThan(1);
  }

  await act(() => documents.discardMedicalDocument());
  expect(latest()).toEqual(everyTab('available'));
  expect(opacity('navigation-tab-records')).toBe(1);
  expect(opacity('navigation-tab-diet')).toBe(1);
});

test('a failed recording save mutes Back until the retry succeeds', async () => {
  const { controller, update } = await renderRoutes();
  await act(async () => {
    controller.push('recording');
  });
  expect(latest()).toEqual({ back: 'available' });
  await update({ stateReady: true, sourceRetryPending: true });
  expect(latest()).toEqual({ back: 'blocked' });
  expect(opacity('navigation-back')).toBe(0.55);
  await update(ready);
  expect(latest()).toEqual({ back: 'available' });
  expect(opacity('navigation-back')).toBe(1);
});

test('a screen that opens in the blocked state is muted once its state is known', async () => {
  const retry = { stateReady: true, sourceRetryPending: true };
  const { controller } = await renderRoutes(retry);
  await act(async () => {
    controller.push('recording');
  });
  expect(latest()).toEqual({ back: 'blocked' });
});

test('opening, going back and switching tabs never show the muted look', async () => {
  const { controller, update } = await renderRoutes({
    stateReady: false,
    sourceRetryPending: false,
  });
  await act(async () => {
    controller.push('recording');
  });
  // Recording still reads its own state here, so Back is blocked but not muted.
  expect(latest()).toEqual({ back: 'paused' });
  expect(opacity('navigation-back')).toBe(1);
  await update(ready);
  expect(latest()).toEqual({ back: 'available' });
  await act(async () => {
    await controller.requestBack();
  });
  await act(async () => {
    await controller.requestTabSwitch(jest.fn());
  });
  expect(latest()).toEqual(everyTab('available'));
  expect(seen()).toEqual(new Set(['available', 'paused']));
});

test('a refused attempt to leave does not unmute a blocked screen', async () => {
  const { controller } = await renderRoutes();
  await act(() => documents.selectMedicalDocument('photos'));
  frames = [];
  await act(async () => {
    expect(await controller.requestTabSwitch(jest.fn())).toBe(false);
  });
  expect(seen()).toEqual(new Set(['blocked']));
});
