import { act, render, screen, within } from '@testing-library/react-native';
import { AppState, StyleSheet } from 'react-native';
import { type HealthSummaryResult } from '../../ragConversation/healthSummary';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import { openSavedGeneratedReportReferences } from '../openSavedGeneratedReportReferences';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import type { GeneratedReportSavedMemory } from '../unifiedSavedMemories';

jest.mock('../openSavedGeneratedReportReferences');

const row: GeneratedReportSavedMemory = {
  sourceKind: 'saved_generated_report',
  id: 'generated-report:synthetic',
  artifactId: 'synthetic',
  reportKind: 'health_summary',
  text: 'Synthetic report reference',
  createdAt: 1000,
};
const oldResult = { marker: 'old' } as unknown as HealthSummaryResult;

function heldReader() {
  const requests: Array<{
    isCurrent: () => boolean;
    resolve: (value: HealthSummaryResult | null) => void;
  }> = [];
  const read = jest.fn(
    (_artifactId: string, isCurrent: () => boolean) =>
      new Promise<HealthSummaryResult | null>(resolve => {
        requests.push({ isCurrent, resolve });
      }),
  );
  jest.mocked(openSavedGeneratedReportReferences).mockResolvedValue({
    readSavedHealthSummaryReference: read,
    readBookmarkedHistoricalHealthSummary: async () => null,
  } as unknown as Awaited<
    ReturnType<typeof openSavedGeneratedReportReferences>
  >);
  return requests;
}

function signal(state: 'background' | 'active') {
  AppState.currentState = state;
  for (const [, listener] of jest.mocked(AppState.addEventListener).mock.calls)
    listener(state);
}

beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(AppState.addEventListener).mockReturnValue({ remove: jest.fn() });
});

test.each([
  ['source deletion', () => notifyLocalSourceDeleted('local')],
  ['local clear', () => notifyLocalDataCleared()],
] as const)(
  'fences a held original synchronously on %s',
  async (_, invalidate) => {
    const requests = heldReader();
    await render(
      <SavedMemoryDetail memoryId={row.id} load={async () => [row]} />,
    );
    const request = requests[0]!;
    expect(request.isCurrent()).toBe(true);
    await act(async () => {
      invalidate();
      request.resolve(oldResult);
      // Child cleanup has not been flushed: the authoritative parent fence owns this.
      expect(request.isCurrent()).toBe(false);
    });
    expect(screen.queryByTestId('saved-generated-report-detail')).toBeNull();
  },
);

test('a background and foreground return keeps the same held read and reads once', async () => {
  const requests = heldReader();
  const load = jest.fn(async () => [row]);
  await render(<SavedMemoryDetail memoryId={row.id} load={load} />);
  const first = requests[0]!;
  await act(async () => {
    signal('background');
    signal('active');
  });
  // An ordinary app switch is neither a data change nor a reason to reread.
  expect(first.isCurrent()).toBe(true);
  expect(load).toHaveBeenCalledTimes(1);
  expect(requests).toHaveLength(1);
  await act(async () => first.resolve(null));
  expect(screen.getByRole('alert')).toBeTruthy();
  await act(async () => {
    signal('background');
    signal('active');
  });
  expect(load).toHaveBeenCalledTimes(1);
  expect(requests).toHaveLength(1);
});

test('opens an authorized summary as a full reader and removes it on source deletion', async () => {
  const prose = 'Synthetic retained summary text. '.repeat(30).trim();
  const reader = heldReader();
  await render(
    <SavedMemoryDetail memoryId={row.id} load={async () => [row]} />,
  );
  await act(async () => {
    reader[0]!.resolve({
      reference: {
        summaryId: 'synthetic',
        window: {
          fromInclusive: '2026-10-01',
          toExclusive: '2026-10-02',
          timeZone: 'UTC',
        },
      },
      analysis: {
        hypotheses: [
          {
            title: 'Synthetic section',
            summary: prose,
            uncertainty: 'Synthetic coverage caveat',
            missingData: ['Synthetic missing detail'],
            supportingEvidence: [],
            contraryEvidence: [],
          },
        ],
        incompleteEvidence: true,
      },
    });
  });
  const summary = screen.getByTestId('health-summary-card');
  expect(summary).not.toHaveStyle({ borderRadius: 16 });
  const body = within(summary).getByTestId(
    'saved-health-summary-section-0-body',
  );
  expect(body).toHaveTextContent(prose);
  expect(body.props.numberOfLines).toBeUndefined();
  expect(within(summary).getByText('Synthetic coverage caveat')).toBeTruthy();
  expect(within(summary).getByText('Synthetic missing detail')).toBeTruthy();
  expect(within(summary).queryByTestId('health-summary-incomplete')).toBeNull();
  expect(within(summary).queryByRole('button')).toBeNull();
  expect(
    screen
      .getAllByTestId(/^(health-summary-card|saved-generated-report-origin)$/)
      .map(section => section.props.testID),
  ).toEqual(['health-summary-card', 'saved-generated-report-origin']);
  // Status and origin form one compact metadata group after the body, so a
  // large-text reader can see the body's end together with its origin.
  const metadata = within(summary).getByTestId('health-summary-metadata');
  expect(
    within(metadata)
      .getAllByTestId(
        /^(health-summary-save-status|saved-generated-report-origin)$/,
      )
      .map(node => node.props.testID),
  ).toEqual(['health-summary-save-status', 'saved-generated-report-origin']);
  expect(metadata).toHaveStyle({ borderTopWidth: StyleSheet.hairlineWidth });
  expect(
    StyleSheet.flatten(
      within(metadata).getByTestId('saved-generated-report-origin').props.style,
    ).borderTopWidth,
  ).toBeUndefined();
  await act(async () => notifyLocalSourceDeleted('local'));
  expect(screen.queryByText(prose)).toBeNull();
});
