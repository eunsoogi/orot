import { act, render } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { AppRuntimeActivation } from '../../appEntry/AppRuntimeActivation';
import {
  useDeferredOverviewSteps,
  type OverviewStepRequest,
} from './useDeferredOverviewSteps';
import { overviewMetricWindow } from './overviewMetricWindow';
import type { OverviewMetricProjection } from './metricProjection';

const mockReadDisplaySteps = jest.fn();
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: { readDisplaySteps: mockReadDisplaySteps },
}));

const projection = {
  metric: 'steps',
  days: [],
  latest: { date: '2026-10-01', value: 300 },
} as unknown as OverviewMetricProjection;

const plan = {
  quantities: [],
  days: [],
  limitations: [],
  window: overviewMetricWindow(new Date()),
};

function View({
  request,
  focused,
  revision,
}: {
  request: OverviewStepRequest;
  focused: boolean;
  revision: { current: number };
}) {
  const result = useDeferredOverviewSteps(request, true, focused, revision);
  return <Text>{result?.metric?.latest.value ?? result?.status}</Text>;
}

test('Steps wait for reveal and settled exact result does not reopen on ordinary return', async () => {
  const appState = jest.replaceProperty(AppState, 'currentState', 'active');
  jest.useFakeTimers();
  const revision = { current: 0 };
  const request = { plan, confirm: async () => true, revision: 0 };
  const node = (active: boolean, focused = true) => (
    <AppRuntimeActivation.Provider value={active}>
      <View request={request} focused={focused} revision={revision} />
    </AppRuntimeActivation.Provider>
  );
  mockReadDisplaySteps.mockImplementation(
    async (_plan, _signal, publish) => {
      publish(projection, async () => true);
      return 'published';
    },
  );
  try {
    const view = render(node(false));
    expect(view.getByText('pending')).toBeTruthy();
    await act(async () => {
      jest.runOnlyPendingTimers();
    });
    expect(mockReadDisplaySteps).not.toHaveBeenCalled();
    view.rerender(node(true));
    await act(async () => {
      jest.runOnlyPendingTimers();
    });
    expect(view.getByText('300')).toBeTruthy();
    expect(mockReadDisplaySteps).toHaveBeenCalledTimes(1);
    view.rerender(node(true, false));
    view.rerender(node(true, true));
    await act(async () => {
      jest.runOnlyPendingTimers();
    });
    expect(view.getByText('300')).toBeTruthy();
    expect(mockReadDisplaySteps).toHaveBeenCalledTimes(1);
  } finally {
    appState.restore();
    jest.useRealTimers();
  }
});
