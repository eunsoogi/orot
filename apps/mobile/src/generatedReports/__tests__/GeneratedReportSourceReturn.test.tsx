import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  installReportAppState,
  reportNativeWitness,
} from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { GeneratedReportSourceDestination } from '../GeneratedReportSourceDestination';
import { openGeneratedReportReader } from '../readers';

jest.mock('../readers', () => ({ openGeneratedReportReader: jest.fn() }));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock('../../aiFeatures/integration/EvidenceSourceDetailScreen', () => ({
  EvidenceSourceDetailScreen: () => {
    const { Text } = require('react-native');
    return <Text>Mounted archived citation</Text>;
  },
}));

const phase = AppState.currentState;
afterEach(() => {
  AppState.currentState = phase;
  jest.restoreAllMocks();
});

test.each(['lock', 'database replacement'])(
  'keeps the archived citation destination on ordinary return and retires on %s',
  async retirement => {
    AppState.currentState = 'active';
    const move = installReportAppState();
    const witness = reportNativeWitness();
    jest.mocked(conversationExecutionNative).mockReturnValue(witness.adapter);
    let databaseCurrent = true;
    const resolve = jest.fn().mockResolvedValue({
      kind: 'detail',
      owner: {},
      reference: { sourceKind: 'personal_record' },
    });
    jest.mocked(openGeneratedReportReader).mockResolvedValue({
      list: jest.fn(),
      read: jest.fn(),
      readBookmarkedDiseasePossibilities: jest.fn(),
      catalogOwnerCurrent: () => databaseCurrent,
      archivedSources: { resolve, read: jest.fn() },
    });
    await render(
      <GeneratedReportSourceDestination
        active
        routeKey="citation"
        onBack={jest.fn()}
        selection={{
          target: {
            sessionId: 'session',
            sessionVersion: 0,
            turnId: 'turn',
            createdAt: '2030-01-01T00:00:00.000Z',
          },
          ordinal: 0,
        }}
      />,
    );
    const original = await screen.findByText('Mounted archived citation');
    await move('background');
    await move('active');
    expect(screen.getByText('Mounted archived citation')).toBe(original);
    expect(resolve).toHaveBeenCalledTimes(1);
    if (retirement === 'lock') {
      await act(() => witness.set(false, true));
    } else {
      await move('background');
      databaseCurrent = false;
      await move('active');
    }
    expect(screen.queryByText('Mounted archived citation')).toBeNull();
    expect(
      screen.getByTestId('generated-report-source-unavailable'),
    ).toBeVisible();
  },
);
