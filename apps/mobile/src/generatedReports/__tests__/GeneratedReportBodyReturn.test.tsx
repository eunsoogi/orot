import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import {
  installReportAppState,
  reportNativeWitness,
} from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { openGeneratedReportReader } from '../readers';
import type { GeneratedReportDetail, GeneratedReportRow } from '../types';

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
  'keeps the mounted report unless its database changes: %s',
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
    ).toBeEnabled();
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
    if (retirement === 'lock')
      expect(screen.getByText('Synthetic report body')).toBe(original);
    else expect(screen.queryByText('Synthetic report body')).toBeNull();
    expect(witness.adapter.protectedDataAvailable).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(1);
  },
);

test.each([true, false])(
  'publishes a delayed daily report only for the same database (current: %s)',
  async sameDatabase => {
    AppState.currentState = 'active';
    const witness = reportNativeWitness();
    jest.mocked(conversationExecutionNative).mockReturnValue(witness.adapter);
    let current = true;
    let finish!: (value: GeneratedReportDetail) => void;
    const read = jest.fn(
      () =>
        new Promise<GeneratedReportDetail>(resolve => {
          finish = resolve;
        }),
    );
    jest.mocked(openGeneratedReportReader).mockResolvedValue({
      list: jest.fn(),
      read,
      readBookmarkedDiseasePossibilities: jest.fn(),
      catalogOwnerCurrent: () => current,
    });
    await render(
      <GeneratedReportDetailDestination
        active
        row={{ ...row, kind: 'daily_report', origin: 'conversation' }}
        openReportSource={jest.fn()}
      />,
    );
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    current = sameDatabase;
    await act(() =>
      finish({
        paragraphs: ['Delayed report body'],
        bookmarkOriginal: jest.fn(),
        conversationSources: {
          target: {
            sessionId: 'session',
            sessionVersion: 0,
            turnId: 'report',
            createdAt: row.createdAt,
          },
          citations: [{ ordinal: 0, kind: 'personal_record' }],
        },
      }),
    );
    expect(Boolean(screen.queryByText('Delayed report body'))).toBe(
      sameDatabase,
    );
    expect(
      Boolean(screen.queryByTestId('generated-report-bookmark-original')),
    ).toBe(sameDatabase);
    expect(
      Boolean(screen.queryByTestId('generated-report-source-citation-0')),
    ).toBe(sameDatabase);
  },
);

test.each(['same database', 'replacement'])(
  'Back from an open citation retains only the exact owned report: %s',
  async scenario => {
    AppState.currentState = 'active';
    const move = installReportAppState();
    const witness = reportNativeWitness();
    jest.mocked(conversationExecutionNative).mockReturnValue(witness.adapter);
    let databaseCurrent = true;
    const body = 'Synthetic report underneath the source';
    const report: GeneratedReportDetail = {
      paragraphs: [body],
      conversationSources: {
        target: {
          sessionId: 'session',
          sessionVersion: 0,
          turnId: row.id,
          createdAt: row.createdAt,
        },
        citations: [{ ordinal: 0, kind: 'personal_record' }],
      },
    };
    const read = jest.fn().mockResolvedValue(report);
    jest.mocked(openGeneratedReportReader).mockResolvedValue({
      list: jest.fn(),
      read,
      readBookmarkedDiseasePossibilities: jest.fn(),
      catalogOwnerCurrent: () => databaseCurrent,
    });
    const child = jest.fn(() => true);
    const route = (active: boolean) => (
      <GeneratedReportDetailDestination
        row={row}
        active={active}
        openReportSource={child}
      />
    );
    const view = await render(route(true));
    const original = await screen.findByText(body);
    await fireEvent.press(
      screen.getByTestId('generated-report-source-citation-0'),
    );
    expect(child).toHaveBeenCalledTimes(1);
    await view.rerender(route(false));
    expect(screen.queryByText(body)).toBeNull();
    databaseCurrent = scenario === 'same database';
    if (databaseCurrent)
      jest
        .mocked(witness.adapter.protectedDataAvailable)
        .mockResolvedValueOnce(null);
    await view.rerender(route(true));
    if (databaseCurrent) {
      expect(screen.getByText(body)).toBe(original);
      expect(
        screen.getByTestId('generated-report-source-citation-0'),
      ).toBeEnabled();
      await move('background');
      await move('active');
      expect(screen.getByText(body)).toBe(original);
      expect(
        screen.getByTestId('generated-report-source-citation-0'),
      ).toBeEnabled();
    } else expect(screen.queryByText(body)).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  },
);
