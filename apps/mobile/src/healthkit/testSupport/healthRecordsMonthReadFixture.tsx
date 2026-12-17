import { AppState } from 'react-native';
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
