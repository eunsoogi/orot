import { fireEvent, render, within } from '@testing-library/react-native';
import { AppointmentSchema } from '@orot/domain';
import { GeneratedReportContent } from '../GeneratedReportContent';
import type { GeneratedReportDetail } from '../types';
import { OverviewPossibilityArtifact } from '../../routes/overview/OverviewPossibilityArtifact';
import { OverviewDailyReportContent } from '../../routes/overview/OverviewDailyReportDetail';
import { OverviewSummaryArtifact } from '../../routes/overview/OverviewDocumentNotices';
import { OverviewReportDetailContext } from '../../routes/overview/OverviewReportNavigation';
import { VisitDayQuestionsContent } from '../../routes/VisitDayQuestionsContent';
import { possibilityReportTemplate } from '../../ragConversation/conversationReportTemplate';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const surface = 'saved-template-text-surface';
const text = 'Synthetic saved section text';
const at = '2035-01-01T12:00:00Z';

test('one saved Disease body uses Records reading layout and retains its existing source opener', async () => {
  const template = possibilityReportTemplate();
  const original = jest.fn(() => true);
  const detail: GeneratedReportDetail = {
    paragraphs: [],
    conversationPossibility: {
      title: template.title,
      sections: template.sections.map((title, index) => ({
        title,
        content: text + index,
      })),
    },
    possibilityOriginalCurrent: original,
    conversationSources: {
      target: {
        turnId: 'synthetic',
        createdAt: at,
        standaloneSummaryRevision: 'synthetic',
      },
      citations: [{ ordinal: 0, kind: 'personal_record' }],
    },
  };
  const onOpenCitation = jest.fn();
  const create = jest.fn();
  const renderEntry = (dedicated: boolean, busy = false) => (
    <OverviewReportDetailContext.Provider value={dedicated}>
      <OverviewPossibilityArtifact
        artifact={{
          state: 'ready',
          detail,
          canCreate: true,
          create,
          ...(busy && { refreshing: true }),
        }}
        onOpenCitation={onOpenCitation}
      />
    </OverviewReportDetailContext.Provider>
  );
  const saved = await render(
    <GeneratedReportContent detail={detail} savedReader />,
  );
  const savedBody = within(saved.getByTestId(surface));
  const style = savedBody.getByText(text + 0).props.style;
  const savedHeaders = savedBody
    .getAllByRole('header')
    .map(item => item.props.children);
  await saved.unmount();
  const ui = await render(renderEntry(true));
  const active = within(ui.getByTestId(surface));
  expect(active.getByText(text + 0).props.style).toEqual(style);
  expect(
    active.getAllByRole('header').map(item => item.props.children),
  ).toEqual(savedHeaders);
  expect(active.queryByTestId('generated-report-source-citation-0')).toBeNull();
  await fireEvent.press(ui.getByTestId('generated-report-source-citation-0'));
  expect(onOpenCitation).toHaveBeenCalledTimes(1);
  expect(onOpenCitation.mock.calls[0]?.[0]).toEqual({
    target: detail.conversationSources!.target,
    ordinal: 0,
  });
  await ui.rerender(renderEntry(true, true));
  await fireEvent.press(ui.getByTestId('generated-report-source-citation-0'));
  expect(onOpenCitation).toHaveBeenCalledTimes(1);
  expect(create).not.toHaveBeenCalled();
  await ui.rerender(renderEntry(false));
  expect(ui.queryByTestId(surface)).toBeNull();
  original.mockReturnValue(false);
  await ui.rerender(renderEntry(true));
  expect(ui.queryByTestId(surface)).toBeNull();
});

test('the same stored Daily report uses the same reading body; actions stay outside', async () => {
  const report = {
    title: 'Synthetic Daily',
    sections: [{ title: 'Synthetic notes', content: text }],
  };
  const savedSources = { timeZone: 'UTC', savedSources: [] };
  const saved = await render(
    <GeneratedReportContent
      detail={{
        paragraphs: [],
        dailyReport: report,
        savedDailySources: savedSources,
      }}
      savedReader
    />,
  );
  const style = within(saved.getByTestId(surface)).getByText(text).props.style;
  await saved.unmount();
  const onRegenerate = jest.fn();
  const ui = await render(
    <OverviewDailyReportContent report={report} onRegenerate={onRegenerate} />,
  );
  expect(ui.getAllByTestId(surface)).toHaveLength(1);
  expect(within(ui.getByTestId(surface)).getByText(text).props.style).toEqual(
    style,
  );
  expect(
    within(ui.getByTestId(surface)).queryByTestId(
      'overview-daily-report-regenerate',
    ),
  ).toBeNull();
  expect(onRegenerate).not.toHaveBeenCalled();
});

test('a saved Health Summary uses the same section reading body in both details', async () => {
  const analysis = {
    presentation: 'symptom_summary' as const,
    hypotheses: [
      {
        title: 'Synthetic section',
        summary: text,
        missingData: ['Synthetic uncertainty'],
        uncertainty: '',
        supportingEvidence: [],
        contraryEvidence: [],
      },
    ],
    savedSummary: {
      status: 'saved' as const,
      id: 'synthetic',
      createdAt: at,
      modelName: 'synthetic',
    },
  };
  const saved = await render(
    <GeneratedReportContent
      detail={{ paragraphs: [], analysis }}
      savedReader
    />,
  );
  const style = within(saved.getByTestId(surface)).getByText(text).props.style;
  await saved.unmount();
  const ui = await render(
    <OverviewReportDetailContext.Provider value>
      <OverviewSummaryArtifact
        summary={{
          result: {
            reference: {
              summaryId: 'synthetic',
              window: {
                fromInclusive: '2034-12-29T00:00:00Z',
                toExclusive: at,
                timeZone: 'UTC',
              },
            },
            analysis,
          },
          onOpenSource: jest.fn(),
          onLinkError: jest.fn(),
        }}
        testID="synthetic-analysis-summary"
      />
    </OverviewReportDetailContext.Provider>,
  );
  expect(within(ui.getByTestId(surface)).getByText(text).props.style).toEqual(
    style,
  );
});

test('a saved Visit widget shares the Records body and uses its own bullet presentation', async () => {
  const appointment = AppointmentSchema.parse({
    id: 'synthetic-visit',
    status: 'scheduled',
    effectiveAt: at,
    recordedAt: at,
    ingestedAt: at,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  });
  const question = {
    id: 'synthetic-question',
    questionText: text,
    rationale: 'Synthetic rationale',
    priority: 'important' as const,
  };
  const saved = await render(
    <GeneratedReportContent
      detail={{ paragraphs: [], visitQuestions: [question] }}
      savedReader
    />,
  );
  const card = within(saved.getByTestId('next-visit-question-0'));
  const style = card.getByText(text).props.style;
  expect(card.getByTestId('question-number-0')).toBeTruthy();
  await saved.unmount();
  const ui = await render(
    <VisitDayQuestionsContent
      appointment={appointment}
      presentation="overview"
      saved={{
        appointmentId: appointment.id,
        questions: [
          {
            ...question,
            identity: { id: question.id, expectedRevision: 'synthetic' },
            position: 0,
            citations: [],
          },
        ],
        savedAppointmentDates: new Map([[question.id, at]]),
        caveats: [],
        restorationNotice: '',
      }}
    />,
  );
  const active = within(ui.getByTestId('next-visit-question-0'));
  expect(
    active.getByTestId('visit-day-question-synthetic-question').props.style,
  ).toEqual({ ...style, fontWeight: '700' });
  expect(
    active.getByTestId('overview-visit-question-bullet', {
      includeHiddenElements: true,
    }),
  ).toBeTruthy();
  expect(active.queryByTestId('question-number-0')).toBeNull();
  expect(active.getByText(question.rationale)).toBeVisible();
  expect(active.queryByTestId('next-visit-question-details-0')).toBeNull();
});
