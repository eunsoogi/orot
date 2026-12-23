import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { AppState, StyleSheet, View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { NavigationGlassFallbackSurface } from '../../navigation/NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import { evidenceVisualRecords } from '../../../e2e/evidenceVisualFixtures';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  installReportAppState,
  reportNativeWitness,
} from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { GeneratedReportSourceDestination } from '../GeneratedReportSourceDestination';
import { openGeneratedReportReader } from '../readers';

jest.mock('../readers', () => ({ openGeneratedReportReader: jest.fn() }));

const selection = {
  target: {
    sessionId: 'session',
    sessionVersion: 0,
    turnId: 'turn',
    createdAt: '2030-01-01T00:00:00.000Z',
  },
  ordinal: 0,
} as const;

function archiveCitationFixture(isCurrent: () => boolean) {
  const resolve = jest.fn().mockResolvedValue({
    kind: 'detail',
    owner: {
      sessionId: 'session',
      sessionVersion: 0,
      requestId: 'request',
      operationRunId: 'run',
      archiveCitation: { ordinal: 0, createdAt: '2030-01-01T00:00:00.000Z' },
    },
    reference: {
      sourceKind: 'personal_record',
      sourceId: 'record',
      sourceRevision: '1',
      evidenceId: 'evidence',
      evidenceRevision: '1',
      locator: { kind: 'local-evidence', token: '1' },
      effectiveTime: '2030-01-01T00:00:00.000Z',
      reviewState: 'reviewed',
    },
  });
  const read = jest.fn().mockResolvedValue({
    status: 'available',
    document: {
      sourceKind: 'personal_record',
      records: [evidenceVisualRecords.measurement],
    },
    retainedSourceCurrent: isCurrent,
  });
  jest.mocked(openGeneratedReportReader).mockResolvedValue({
    list: jest.fn(),
    read: jest.fn(),
    readBookmarkedDiseasePossibilities: jest.fn(),
    catalogOwnerCurrent: isCurrent,
    archivedSources: { resolve, read },
  });
  return { resolve, read };
}

const phase = AppState.currentState;
afterEach(() => {
  AppState.currentState = phase;
  jest.restoreAllMocks();
});

test.each(['lock', 'database replacement'])(
  'keeps the archived citation on return and handles %s',
  async retirement => {
    AppState.currentState = 'active';
    const move = installReportAppState();
    const witness = reportNativeWitness();
    jest.mocked(conversationExecutionNative).mockReturnValue(witness.adapter);
    let databaseCurrent = true;
    const { resolve, read } = archiveCitationFixture(() => databaseCurrent);
    await render(
      <GeneratedReportSourceDestination
        active
        routeKey="citation"
        onBack={jest.fn()}
        selection={selection}
      />,
    );
    const original = await screen.findByText('70.5 kg');
    await move('background');
    await move('active');
    expect(screen.getByText('70.5 kg')).toBe(original);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    if (retirement === 'lock') {
      await act(() => witness.set(false, true));
      expect(screen.getByText('70.5 kg')).toBe(original);
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledTimes(1);
    } else {
      await move('background');
      databaseCurrent = false;
      await move('active');
      expect(screen.queryByText('70.5 kg')).toBeNull();
      expect(
        screen.getByTestId('generated-report-source-unavailable'),
      ).toBeVisible();
    }
  },
);

test('an unavailable citation with no title room keeps one reachable Retry and its scroll view', async () => {
  AppState.currentState = 'active';
  installReportAppState();
  jest
    .mocked(conversationExecutionNative)
    .mockReturnValue(reportNativeWitness().adapter);
  const { read } = archiveCitationFixture(() => true);
  read.mockResolvedValueOnce({ status: 'unavailable' });

  const frame = { x: 0, y: 0, width: 390, height: 768 };
  const safe = { top: 59, right: 0, bottom: 34, left: 0 };
  type Measure = (
    ancestor: HostInstance,
    receive: (x: number, y: number, width: number, height: number) => void,
  ) => void;
  const native = View as unknown as { prototype: { measureLayout: Measure } };
  const measure = jest
    .spyOn(native.prototype, 'measureLayout')
    .mockImplementation((_host, receive) => receive(0, 0, frame.width, 66));
  const controller = createNavigationController('citation');
  const readBody = () => screen.getByTestId('ai-feature-source-detail');
  const hidden = { includeHiddenElements: true };
  const regionTop = () =>
    StyleSheet.flatten(
      screen.getByTestId('navigation-content-region').props.style,
    ).top;
  const retry = 'ai-feature-source-retry';
  const hosted = 'navigation-hosted-route-actions';
  const layout = (x: number, y: number, width: number, height: number) => ({
    nativeEvent: { layout: { x, y, width, height } },
  });
  const reportTitle = async (width: number) => {
    await fireEvent(
      screen.getByTestId('navigation-registered-heading-band', hidden),
      'layout',
      layout(0, 0, frame.width, 66),
    );
    await fireEvent(
      screen.getByTestId('navigation-registered-heading-title', hidden),
      'layout',
      layout(20, 24, width, 34),
    );
  };
  const view = await render(
    <SafeAreaInsetsContext.Provider value={safe}>
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        contentLayoutOwner="screen"
        surface={NavigationGlassFallbackSurface}
      >
        {actions => (
          <GeneratedReportSourceDestination
            active
            ownership={actions.ownership}
            routeKey={actions.route.key}
            onBack={actions.onBack}
            selection={selection}
          />
        )}
      </NavigationRouteAdapter>
    </SafeAreaInsetsContext.Provider>,
  );
  try {
    await screen.findByTestId('ai-feature-source-unavailable');
    await fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor', hidden),
      'geometryChange',
      {
        nativeEvent: {
          hasHinge: false,
          windowBounds: frame,
          safeAreaInsets: safe,
          reservedRegionsSupported: true,
          reservedRegions: [],
          navigationSide: 'bottom',
        },
      },
    );
    await fireEvent(
      screen.getByTestId('navigation-visible-viewport'),
      'layout',
      layout(0, 0, frame.width, frame.height),
    );
    await reportTitle(175);
    expect(regionTop()).toBe(59);
    expect(within(screen.getByTestId(hosted)).getByTestId(retry)).toBeEnabled();
    const scroll = readBody();
    await fireEvent.scroll(scroll, {
      nativeEvent: { contentOffset: { x: 0, y: 80 } },
    });

    await reportTitle(360);
    expect(regionTop()).toBe(59);
    expect(screen.queryByTestId('navigation-route-floating-header')).toBeNull();
    expect(screen.queryByTestId(hosted)).toBeNull();
    expect(screen.getAllByTestId(retry)).toHaveLength(1);
    expect(
      within(screen.getByTestId('navigation-direct-pending-dock')).getByTestId(
        retry,
      ),
    ).toBeEnabled();
    expect(readBody()).toBe(scroll);
    expect(readBody().props.contentOffset).toBeUndefined();
    expect(
      StyleSheet.flatten(scroll.props.contentContainerStyle).paddingTop,
    ).toBe(24);
    expect(
      within(scroll).getByTestId('ai-feature-source-heading'),
    ).toBeVisible();
    expect(read).toHaveBeenCalledTimes(1);

    await reportTitle(175);
    expect(regionTop()).toBe(59);
    expect(within(screen.getByTestId(hosted)).getByTestId(retry)).toBeEnabled();
    expect(readBody()).toBe(scroll);

    await reportTitle(360);
    await fireEvent.press(screen.getByTestId(retry));
    expect(await screen.findByText('70.5 kg')).toBeVisible();
    expect(read).toHaveBeenCalledTimes(2);
    expect(readBody()).toBe(scroll);
  } finally {
    await view.unmount();
    measure.mockRestore();
  }
});
