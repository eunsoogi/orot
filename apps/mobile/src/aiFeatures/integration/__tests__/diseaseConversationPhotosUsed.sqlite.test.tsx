import { render, screen } from '@testing-library/react-native';
import { DiseaseHypothesesScreenOutput } from '../../../diseaseHypotheses/DiseaseHypothesesScreenOutput';
import type {
  DiseaseHypothesisAnalysis,
  DiseaseHypothesisRunOutcome,
} from '../../../diseaseHypotheses/types';
import { usedConversationPhotos } from '../../../diseaseHypotheses/usedConversationPhotos';
import { GeneratedReportContent } from '../../../generatedReports/GeneratedReportContent';
import { projectGeneratedSummaryDetail } from '../../../generatedReports/summaryDetail';
import {
  firstJPEG,
  openPhotoAnalysis,
  period,
  secondJPEG,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { diseaseRunnerWithConversation } from '../diseaseConversationEvidence';
import { remapSavedAnalysis } from '../savedAnalysis';

type Workflow = Parameters<
  Parameters<typeof diseaseRunnerWithConversation>[0]
>[0];
// The reviewed period uses the device time zone, so the label date does too.
const attached = new Intl.DateTimeFormat('en-CA', {
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
}).format(new Date(period.fromInclusive));
const day = (offset: number) =>
  new Date(Date.parse(period.fromInclusive) + offset * 86_400_000);
const dateOf = (at: Date) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }).format(at);
const result = {
  status: 'workflow',
  result: {
    status: 'result',
    value: {
      hypotheses: [
        {
          title: '합성 가능성',
          summary: '합성 요약',
          supportingEvidence: [],
          contraryEvidence: [],
          uncertainty: '합성 한계',
          missingData: [],
        },
      ],
    },
    citations: [],
    coverage: [],
    checkpoint: {},
  },
} as unknown as DiseaseHypothesisRunOutcome;

async function possibility(f: Awaited<ReturnType<typeof openPhotoAnalysis>>) {
  const run = diseaseRunnerWithConversation(
    jest.fn(async (_workflow: Workflow) => result) as never,
    f.selected,
    f.photo.controller.signal,
    () => period.toExclusive,
  );
  const outcome = await run(
    { request: '질환 가능성' } as unknown as Workflow,
    undefined,
  );
  if (outcome.status !== 'workflow' || outcome.result.status !== 'result')
    throw new Error('Expected a result.');
  return outcome.result.value;
}

test('a possibility result lists each used Conversation photo label with its count, and the saved result keeps it', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [firstJPEG, secondJPEG]);
    await f.add('2', [secondJPEG], 1, day(-1).toISOString());
    const value = await possibility(f);
    // Listed in attachment order, as the photos were sent.
    expect(value.conversationPhotos).toEqual([
      `대화 사진 · 첨부일 ${dateOf(day(-1))} 1장`,
      `대화 사진 · 첨부일 ${attached} 2장`,
    ]);
    // The list is app-written; the model's missing data stays its own.
    expect(value.hypotheses[0]!.missingData).toEqual([]);
    const saved = remapSavedAnalysis(value, ref => ref);
    expect(saved.conversationPhotos).toEqual(value.conversationPhotos);
    await render(
      <DiseaseHypothesesScreenOutput
        state={{ status: 'result', value }}
        preview=""
        lastOperation="assessment"
        hasSharedCancel={false}
        onCancel={() => {}}
        onOpenSource={() => {}}
      />,
    );
    expect(screen.getByText('참고한 대화 사진')).toBeTruthy();
    expect(
      screen.getByTestId('disease-conversation-photo-1'),
    ).toHaveTextContent(`• 대화 사진 · 첨부일 ${attached} 2장`);
    expect(screen.getByText(/진단 근거로 쓰지 않았어요/)).toBeTruthy();
    await screen.unmount();
    await render(
      <GeneratedReportContent detail={projectGeneratedSummaryDetail(saved)} />,
    );
    expect(
      screen.getByTestId('disease-conversation-photo-0'),
    ).toHaveTextContent(`• 대화 사진 · 첨부일 ${dateOf(day(-1))} 1장`);
  } finally {
    f.close();
  }
});

test('a run without a used photo shows no photo list', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    const value = await possibility(f);
    expect(value).not.toHaveProperty('conversationPhotos');
    await render(
      <DiseaseHypothesesScreenOutput
        state={{ status: 'result', value }}
        preview=""
        lastOperation="assessment"
        hasSharedCancel={false}
        onCancel={() => {}}
        onOpenSource={() => {}}
      />,
    );
    expect(screen.queryByTestId('disease-conversation-photos-used')).toBeNull();
  } finally {
    f.close();
  }
});

test('a summary or a malformed saved list never shows a photo list', () => {
  const base: DiseaseHypothesisAnalysis = { hypotheses: [] };
  expect(
    usedConversationPhotos({ ...base, conversationPhotos: ['대화 사진 1장'] }),
  ).toEqual(['대화 사진 1장']);
  expect(
    usedConversationPhotos({
      ...base,
      presentation: 'symptom_summary',
      conversationPhotos: ['대화 사진 1장'],
    }),
  ).toBeUndefined();
  expect(
    usedConversationPhotos({
      ...base,
      conversationPhotos: [1] as unknown as string[],
    }),
  ).toBeUndefined();
  expect(
    usedConversationPhotos({
      ...base,
      conversationPhotos: Array(5).fill('대화 사진 1장'),
    }),
  ).toBeUndefined();
});
