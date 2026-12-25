import { render, screen } from '@testing-library/react-native';
import { DiseaseHypothesesScreenOutput } from '../../../diseaseHypotheses/DiseaseHypothesesScreenOutput';
import type { DiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/types';
import { usedConversationPhotos } from '../../../diseaseHypotheses/usedConversationPhotos';
import { GeneratedReportContent } from '../../../generatedReports/GeneratedReportContent';
import { projectGeneratedSummaryDetail } from '../../../generatedReports/summaryDetail';
import {
  firstJPEG,
  openPhotoAnalysis,
  period,
  secondJPEG,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { remapSavedAnalysis } from '../savedAnalysis';
import { runRoutedPossibility } from '../testSupport/routedPossibilityRunFixture';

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
const analysis: DiseaseHypothesisAnalysis = {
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
};

test('a Conversation report lists each used photo label with its count', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [firstJPEG, secondJPEG]);
    await f.add('2', [secondJPEG], 1, day(-1).toISOString());
    // Listed in attachment order, as the photos were sent.
    expect((await runRoutedPossibility(f)).appLines).toEqual([
      `이 결과에 참고한 사진: 대화 사진 · 첨부일 ${dateOf(day(-1))} 1장`,
      `이 결과에 참고한 사진: 대화 사진 · 첨부일 ${attached} 2장`,
    ]);
  } finally {
    f.close();
  }
});

test('a run without a used photo adds no photo line', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    expect((await runRoutedPossibility(f)).appLines).toEqual([]);
  } finally {
    f.close();
  }
});

test('an earlier saved possibility keeps its used photo list in both readers', async () => {
  const saved = remapSavedAnalysis(
    {
      ...analysis,
      conversationPhotos: [
        '대화 사진 · 첨부일 2035-01-01 1장',
        '대화 사진 · 첨부일 2035-01-02 2장',
      ],
    },
    ref => ref,
  );
  await render(
    <DiseaseHypothesesScreenOutput analysis={saved} onOpenSource={() => {}} />,
  );
  expect(screen.getByText('참고한 대화 사진')).toBeTruthy();
  expect(screen.getByTestId('disease-conversation-photo-1')).toHaveTextContent(
    '• 대화 사진 · 첨부일 2035-01-02 2장',
  );
  expect(screen.getByText(/진단 근거로 쓰지 않았어요/)).toBeTruthy();
  await screen.unmount();
  await render(
    <GeneratedReportContent detail={projectGeneratedSummaryDetail(saved)} />,
  );
  expect(screen.getByTestId('disease-conversation-photo-0')).toHaveTextContent(
    '• 대화 사진 · 첨부일 2035-01-01 1장',
  );
});

test('a saved possibility without a used photo shows no photo list', async () => {
  await render(
    <DiseaseHypothesesScreenOutput
      analysis={analysis}
      onOpenSource={() => {}}
    />,
  );
  expect(screen.queryByTestId('disease-conversation-photos-used')).toBeNull();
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
