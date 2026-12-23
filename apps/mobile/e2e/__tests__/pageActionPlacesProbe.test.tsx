import '../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ActionSheetIOS, AppState, Dimensions } from 'react-native';
import {
  measureBottomRow,
  pageActionLayout,
  pageActionPositions,
} from '../../src/navigation/testSupport/pageActionPositions';
import { ordinary } from '../../src/navigation/testSupport/physicalRailHarness';
import { PageActionPlacesProbe } from '../pageActionPlacesProbeEntry';
import { selectTestRoute } from '../testRoute';

// The native services of the page have no part in its actions.
jest.mock('../../src/agent/polyfills', () => ({}));
jest.mock('../../src/recording/useAutomaticRecordingTranscription', () => ({
  useAutomaticRecordingTranscription: () => ({}),
}));
jest.mock('../../src/recording/recordingService', () => ({
  recordingService: {},
}));
jest.mock('../../src/recording/RecordingPlaybackControls', () => () => null);
jest.mock('../../src/transcription/TranscriptEvidencePanel', () => () => null);
jest.mock('../../src/transcription/transcriptEvidenceService', () => ({
  transcriptEvidenceService: { load: async () => null },
}));

const metrics = globalThis as typeof globalThis & {
  __OROT_TEST_PAGE_METRICS__?: null;
};
const phase = AppState.currentState;
const original = {
  window: Dimensions.get('window'),
  screen: Dimensions.get('screen'),
};
const resize = (width: number) => {
  const size = { width, height: 874, scale: 3, fontScale: 1 };
  Dimensions.set({ window: size, screen: size });
};
beforeEach(() => {
  AppState.currentState = 'active';
  metrics.__OROT_TEST_PAGE_METRICS__ = null;
});
afterEach(() => {
  AppState.currentState = phase;
  delete metrics.__OROT_TEST_PAGE_METRICS__;
  Dimensions.set(original);
  jest.restoreAllMocks();
});

/** The chrome of the app waits for the first window measurement. */
const measureOrdinaryPhone = () =>
  fireEvent(
    screen
      .getAllByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      })
      .at(-1)!,
    'geometryChange',
    { nativeEvent: ordinary },
  );

const control = 'page-action-places-control';
const moreId = 'navigation-page-action-overflow';
const deleteId = 'saved-recording-detail-delete';
const exportId = 'recording-export-menu';

test('the native scenario name opens this probe', () => {
  expect(selectTestRoute({ OROT_TEST_SCENARIO: 'page-action-places' })).toBe(
    'page-action-places',
  );
  expect(() =>
    PageActionPlacesProbe({ settings: { OROT_PAGE_ACTIONS: 'other' } }),
  ).toThrow('Unsupported page action scenario');
});

test('the narrow recording page walks 0, 1 and 2 review actions and needs More', async () => {
  resize(320);
  const sheet = jest
    .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
    .mockImplementation(() => {});
  await render(
    <PageActionPlacesProbe
      settings={{
        OROT_PAGE_ACTIONS: 'recording',
        OROT_PAGE_ACTIONS_LANE: 'narrow',
      }}
    />,
  );
  const seen: string[][] = [];
  const places = new Set<number>();
  const read = async () => {
    await measureBottomRow(320);
    expect(pageActionLayout()).toBe('bottom');
    const positions = pageActionPositions(320);
    seen.push(Object.keys(positions));
    places.add(positions[deleteId]!);
  };
  await read();
  await fireEvent.press(screen.getByTestId(control));
  await read();
  await fireEvent.press(screen.getByTestId('encounter-start'));
  await read();
  await fireEvent.press(screen.getByTestId('encounter-save'));
  await read();
  await fireEvent.press(screen.getByTestId('encounter-start'));
  await read();
  await fireEvent.press(screen.getByTestId(moreId));
  await act(async () => sheet.mock.lastCall![1](0));
  await read();
  const one = ['encounter-start', exportId, deleteId];
  const two = ['encounter-save', moreId, deleteId];
  expect(seen).toEqual([[exportId, deleteId], one, two, one, two, one]);
  expect(places.size).toBe(1);
});

test('a start delay keeps the candidates back', async () => {
  jest.useFakeTimers();
  try {
    await render(
      <PageActionPlacesProbe
        settings={{
          OROT_PAGE_ACTIONS: 'recording',
          OROT_PAGE_ACTIONS_START_DELAY_MS: '5000',
        }}
      />,
    );
    await measureOrdinaryPhone();
    await fireEvent.press(screen.getByTestId(control));
    await fireEvent.press(screen.getByTestId('encounter-start'));
    expect(screen.getByTestId('encounter-cancel')).toBeTruthy();
    await act(async () => jest.advanceTimersByTimeAsync(5000));
    expect(screen.getByTestId('encounter-save')).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});

test('the Diet page selects its meal and toggles Undo beside the same actions', async () => {
  resize(402);
  await render(
    <PageActionPlacesProbe settings={{ OROT_PAGE_ACTIONS: 'diet' }} />,
  );
  await measureOrdinaryPhone();
  expect(screen.queryByTestId('rotation-transition-request')).toBeNull();
  const card = await screen.findByTestId(/^diet-meal-card-synthetic/);
  await fireEvent.press(screen.getByTestId('diet-export-select'));
  const actions = () =>
    screen
      .getAllByTestId(/^diet-export-(cancel|execute|delete)$/)
      .map(action => action.props.testID);
  const order = [
    'diet-export-cancel',
    'diet-export-execute',
    'diet-export-delete',
  ];
  expect(actions()).toEqual(order);
  await fireEvent.press(card);
  expect(screen.getByTestId('diet-export-delete')).toBeEnabled();
  await fireEvent.press(screen.getByTestId(control));
  expect(screen.getByTestId('diet-undo-bar')).toBeTruthy();
  expect(actions()).toEqual(order);
  await fireEvent.press(screen.getByTestId(control));
  expect(screen.queryByTestId('diet-undo-bar')).toBeNull();
  expect(screen.getByTestId('diet-export-delete')).toBeEnabled();
});

test.each(['recording', 'diet'])(
  'the Duo test can rotate the window of the %s page',
  async page => {
    await render(
      <PageActionPlacesProbe
        settings={{
          OROT_PAGE_ACTIONS: page,
          OROT_TEST_ROTATION_GEOMETRY_SESSION: 'session',
        }}
      />,
    );
    expect(screen.getByTestId('rotation-geometry-request')).toBeTruthy();
    expect(screen.getByTestId('rotation-transition-request')).toBeTruthy();
  },
);
