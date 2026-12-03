import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  installReportAppState,
  reportNativeWitness,
} from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { openGeneratedReportReader } from '../readers';
import type { GeneratedReportRow } from '../types';

jest.mock('../readers', () => ({ openGeneratedReportReader: jest.fn() }));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

const row: GeneratedReportRow = {
  id: 'report',
  key: 'summary:report',
  kind: 'health_summary',
  origin: 'summary',
  createdAt: '2030-01-01T00:00:00.000Z',
  unavailable: false,
};
const previous = AppState.currentState;
afterEach(() => {
  AppState.currentState = previous;
  jest.restoreAllMocks();
});

test.each(['lock', 'database replacement'])(
  'keeps the mounted report through an inconclusive reproof and retires on %s',
  async retirement => {
    AppState.currentState = 'active';
    const move = installReportAppState();
    const witness = reportNativeWitness();
    jest.mocked(conversationExecutionNative).mockReturnValue(witness.adapter);
    let current = true;
    const read = jest.fn().mockResolvedValue({
      paragraphs: ['Synthetic report body'],
      bookmarkOriginal: jest.fn(),
    });
    jest.mocked(openGeneratedReportReader).mockResolvedValue({
      list: jest.fn(),
      read,
      readBookmarkedDiseasePossibilities: jest.fn(),
      catalogOwnerCurrent: () => current,
    });
    await render(<GeneratedReportDetailDestination row={row} active />);
    const original = await screen.findByText('Synthetic report body');
    jest
      .mocked(witness.adapter.protectedDataAvailable)
      .mockResolvedValueOnce(null);
    await move('background');
    await move('active');
    expect(screen.getByText('Synthetic report body')).toBe(original);
    expect(
      screen.getByTestId('generated-report-bookmark-original'),
    ).toBeDisabled();
    expect(read).toHaveBeenCalledTimes(1);
    await move('background');
    await move('active');
    expect(
      screen.getByTestId('generated-report-bookmark-original'),
    ).toBeEnabled();
    expect(screen.getByText('Synthetic report body')).toBe(original);

    if (retirement === 'lock') await act(() => witness.set(false, true));
    else {
      await move('background');
      current = false;
      await move('active');
    }
    expect(screen.queryByText('Synthetic report body')).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  },
);
