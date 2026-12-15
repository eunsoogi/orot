import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { GeneratedReportDetailPresentation } from '../../generatedReports/GeneratedReportDetailPresentation';
import { OverviewReportDetail } from './OverviewReportNavigation';
import { reference } from '../../diseaseHypotheses/testSupport/taskTestSupport';
import { createDailyReportIdentity } from '@orot/domain';
import { DailyReportSourceLinks } from '../../aiFeatures/integration/DailyReportSourceLinks';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';

const detail = {
  paragraphs: ['Retained possibility paragraph'],
  conversationSources: {
    target: {
      sessionId: 'synthetic',
      sessionVersion: 1,
      turnId: 'synthetic-turn',
      createdAt: '2035-01-01T00:00:00.000Z',
    },
    citations: [{ kind: 'personal_record', ordinal: 0 }],
  },
} as const;

test('only the submitting report disables its retained source controls', async () => {
  const openPossibility = jest.fn();
  const resolveDaily = jest.fn(async () => ({
    status: 'current' as const,
    sources: [reference],
  }));
  const surface = (possibilityBusy: boolean, dailyBusy: boolean) => (
    <>
      <OverviewPossibilityArtifact
        artifact={{
          state: 'ready',
          actionBusy: possibilityBusy,
          canCreate: true,
          create: jest.fn(),
          detail,
        }}
        onOpenCitation={openPossibility}
      />
      <DailyReportSourceLinks
        identity={createDailyReportIdentity('2035-01-01', 'UTC')}
        runId="synthetic-run"
        revision={1}
        resolve={resolveDaily}
        controlsDisabled={dailyBusy}
        onOpen={jest.fn()}
        onStale={jest.fn()}
        testIDPrefix="daily"
      />
    </>
  );
  const view = await render(surface(false, false));
  await waitFor(() =>
    expect(screen.getByText('Retained possibility paragraph')).toBeVisible(),
  );
  const retained = screen.getByTestId('generated-report-detail');
  await view.rerender(surface(true, false));
  const possibility = 'generated-report-source-citation-0';
  const daily = 'daily-sources';
  expect(screen.getByTestId('generated-report-detail')).toBe(retained);
  expect(screen.getByText('Retained possibility paragraph')).toBeVisible();
  expect(screen.getByTestId(possibility)).toBeDisabled();
  expect(screen.getByTestId(daily)).toBeEnabled();
  await fireEvent.press(screen.getByTestId(possibility));
  await fireEvent.press(screen.getByTestId(daily));
  expect(openPossibility).not.toHaveBeenCalled();
  expect(resolveDaily).toHaveBeenCalledTimes(1);

  await view.rerender(surface(false, true));
  expect(screen.getByTestId(possibility)).toBeEnabled();
  const dailyCitation = 'daily-individual-member-0';
  expect(screen.getByTestId(dailyCitation)).toBeDisabled();
  await fireEvent.press(screen.getByTestId(possibility));
  await fireEvent.press(screen.getByTestId(dailyCitation));
  expect(openPossibility).toHaveBeenCalledTimes(1);
  expect(resolveDaily).toHaveBeenCalledTimes(1);
});

test.each([320, 1024])(
  'the same saved Possibility keeps its body and citation in both detail owners at %i',
  async width => {
    const window = Dimensions.get('window');
    Dimensions.set({ window: { ...window, width } });
    const { target, citations } = detail.conversationSources;
    const create = jest.fn();
    const overview = jest.fn();
    const records = jest.fn();
    try {
      await render(
        <>
          <OverviewReportDetail kind="possibilities">
            <OverviewPossibilityArtifact
              artifact={{ state: 'ready', detail, canCreate: true, create }}
              onOpenCitation={overview}
            />
          </OverviewReportDetail>
          <GeneratedReportDetailPresentation
            row={{
              id: target.turnId,
              key: 'conversation:' + target.turnId,
              createdAt: target.createdAt,
              kind: 'possibilities',
              origin: 'conversation',
              unavailable: false,
            }}
            state={{ status: 'ready', detail, generation: 1 }}
            onRetry={jest.fn()}
            isCurrent={() => true}
            onOpenCitation={records}
          />
        </>,
      );
      const shells = [
        'overview-analysis-possibilities',
        'generated-material-detail',
      ].map(id => screen.getByTestId(id));
      const [overviewStyle, recordsStyle] = shells.map(shell =>
        StyleSheet.flatten(shell.props.style),
      );
      expect(recordsStyle).toEqual(overviewStyle);
      const bodyStyles: unknown[] = [];
      for (const shell of shells) {
        const reader = within(shell);
        await waitFor(() =>
          expect(reader.getByText(detail.paragraphs[0])).toBeVisible(),
        );
        const surfaces = reader.getAllByTestId('saved-template-text-surface');
        expect(surfaces).toHaveLength(1);
        const paragraph = within(surfaces[0]!).getByTestId(
          'generated-report-paragraph-0',
        );
        bodyStyles.push([
          StyleSheet.flatten(surfaces[0]!.props.style),
          StyleSheet.flatten(paragraph.props.style),
        ]);
        const source = reader.getByTestId('generated-report-source-citation-0');
        expect(source.props.accessibilityRole).toBe('button');
        await fireEvent.press(source);
      }
      expect(bodyStyles[1]).toEqual(bodyStyles[0]);
      for (const open of [overview, records]) {
        expect(open).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith({ target, ordinal: 0 }, citations[0]);
      }
      expect(create).not.toHaveBeenCalled();
    } finally {
      await act(() => Dimensions.set({ window }));
    }
  },
);
