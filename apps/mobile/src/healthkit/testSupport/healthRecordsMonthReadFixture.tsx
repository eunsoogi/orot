import { AppState } from 'react-native';
import { act, type RenderResult } from '@testing-library/react-native';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';

jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

jest.mock('../../ui/charts', () => {
  const { Text } = require('react-native');
  return {
    ChartPlot: (props: { testID: string }) => (
      <Text testID={props.testID}>{JSON.stringify(props)}</Text>
    ),
  };
});

const initialAppPhase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue(null);
});
afterEach(() => {
  AppState.currentState = initialAppPhase;
});

export const monthChartFixtureWindow = {
  fromInclusive: '2026-11-01T00:00:00.000Z',
  toInclusive: '2026-11-30T12:00:00.000Z',
};

export const stepChart = (value: number) => ({
  kind: 'quantity' as const,
  rows: [
    {
      effectiveAt: '2026-11-08T12:00:00.000Z',
      concept: 'step_count',
      unit: 'count',
      source: '["imported","healthkit","synthetic","watch"]',
      sampleCount: 1,
      min: value,
      max: value,
      mean: value,
      sum: value,
    },
  ],
});

export function installProtection() {
  let emit!: (event: ConversationExecutionEvent) => void;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
    subscribe(listener) {
      emit = listener;
      return () => {};
    },
  });
  return (available: boolean) =>
    act(async () => emit({ kind: 'protectedData', available }));
}

export function displayedStepValue(view: Pick<RenderResult, 'getByTestId'>) {
  const plot = view.getByTestId('health-record-chart-values-steps');
  return JSON.parse(plot.props.children).data.series[0]?.points[0].value;
}
