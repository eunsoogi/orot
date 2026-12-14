import { fireEvent, render, screen } from '@testing-library/react-native';
import { DiseaseHypothesesScreen } from '../DiseaseHypothesesScreen';
import type {
  DiseaseHypothesisAnalysis,
  DiseaseHypothesisRunOutcome,
} from '../task';

const reference = {
  sourceKind: 'personal_record' as const,
  sourceId: 'record-1',
  sourceRevision: '1',
  evidenceId: 'evidence-1',
  evidenceRevision: '1',
  locator: { kind: 'structured_record', recordId: 'record-1' },
  effectiveTime: null,
  reviewState: 'reviewed' as const,
};

const analysis: DiseaseHypothesisAnalysis = {
  hypotheses: [
    {
      title: '검토할 가능성',
      summary: '저장된 기록과 일부 맞는 부분이 있어요.',
      supportingEvidence: [reference],
      contraryEvidence: [],
      uncertainty: '자료가 제한적이에요.',
      missingData: ['진료 기록'],
    },
  ],
};

test('shows loading and opens the source citation for a result', async () => {
  let resolve!: (value: DiseaseHypothesisRunOutcome) => void;
  const onGenerate = jest.fn(
    () =>
      new Promise<DiseaseHypothesisRunOutcome>(done => {
        resolve = done;
      }),
  );
  const onOpenSource = jest.fn();
  await render(
    <DiseaseHypothesesScreen
      onBack={jest.fn()}
      onGenerate={onGenerate}
      onOpenSource={onOpenSource}
    />,
  );
  await fireEvent.press(screen.getByTestId('disease-hypotheses-generate'));
  expect(screen.getByTestId('disease-hypotheses-activity')).toBeTruthy();
  expect(
    screen.getByTestId('disease-hypotheses-generate').props.accessibilityState,
  ).toMatchObject({ busy: true, disabled: true });
  resolve({
    status: 'workflow',
    result: {
      status: 'result',
      value: analysis,
      citations: [reference],
      coverage: [],
      checkpoint: {} as never,
    },
  });
  expect(await screen.findByTestId('disease-hypotheses-results')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(/원문 근거 열기/));
  expect(onOpenSource).toHaveBeenCalledWith(reference);
});

test('shows an insufficient-data state when the shared workflow finds gaps', async () => {
  const onGenerate = jest.fn(async () => ({
    status: 'workflow' as const,
    result: {
      status: 'needs_clarification' as const,
      reason: 'gaps',
      coverage: [],
      checkpoint: {} as never,
    },
  }));
  await render(
    <DiseaseHypothesesScreen
      onBack={jest.fn()}
      onGenerate={onGenerate}
      onOpenSource={jest.fn()}
    />,
  );
  await fireEvent.press(screen.getByTestId('disease-hypotheses-generate'));
  expect(
    await screen.findByTestId('disease-hypotheses-insufficient'),
  ).toBeTruthy();
  expect(screen.getByText(/더 많은 기록이나 근거/)).toBeTruthy();
});

test('states when no additional information was found', async () => {
  const outcome: DiseaseHypothesisRunOutcome = {
    status: 'workflow',
    result: {
      status: 'result',
      value: {
        hypotheses: [{ ...analysis.hypotheses[0], missingData: [] }],
      },
      citations: [reference],
      coverage: [],
      checkpoint: {} as never,
    },
  };
  await render(
    <DiseaseHypothesesScreen
      onBack={jest.fn()}
      onGenerate={async () => outcome}
      onOpenSource={jest.fn()}
    />,
  );

  await fireEvent.press(screen.getByTestId('disease-hypotheses-generate'));
  expect(await screen.findByText('확인된 추가 정보가 없어요.')).toBeTruthy();
});

test('shows a recoverable error when analysis cannot run', async () => {
  const onGenerate = jest.fn(async () => {
    throw new Error('provider unavailable');
  });
  await render(
    <DiseaseHypothesesScreen
      onBack={jest.fn()}
      onGenerate={onGenerate}
      onOpenSource={jest.fn()}
    />,
  );
  await fireEvent.press(screen.getByTestId('disease-hypotheses-generate'));
  expect(await screen.findByText(/가능성을 정리하지 못했어요/)).toBeTruthy();
});

test('distinguishes provider input refusal from missing health records', async () => {
  await render(
    <DiseaseHypothesesScreen
      onBack={jest.fn()}
      onOpenSource={jest.fn()}
      onGenerate={async () => ({
        status: 'workflow',
        result: {
          status: 'unavailable',
          reason: 'Provider declined the request',
          providerErrorCode: 'unsupported_input',
          checkpoint: {} as never,
        },
      })}
    />,
  );
  await fireEvent.press(screen.getByTestId('disease-hypotheses-generate'));
  expect(
    await screen.findByText(/선택한 AI가 이 요청에 응답할 수 없어요/),
  ).toBeTruthy();
  expect(screen.queryByTestId('disease-hypotheses-insufficient')).toBeNull();
});

test('explains native safety refusal and opens provider selection without automatic retry', async () => {
  const selectProvider = jest.fn();
  const generate = jest.fn(async () => ({
    status: 'workflow' as const,
    result: {
      status: 'unavailable' as const,
      reason: 'Model declined',
      providerErrorCode: 'safety_refusal' as const,
      checkpoint: {} as never,
    },
  }));
  await render(
    <DiseaseHypothesesScreen
      onBack={jest.fn()}
      onOpenSource={jest.fn()}
      onGenerate={generate}
      onOpenProviderSelection={selectProvider}
    />,
  );
  await fireEvent.press(screen.getByTestId('disease-hypotheses-generate'));
  expect(await screen.findByText(/선택한 AI가 안전 정책/)).toBeTruthy();
  expect(screen.queryByTestId('disease-hypotheses-insufficient')).toBeNull();
  await fireEvent.press(
    screen.getByTestId('disease-hypotheses-select-provider'),
  );
  expect(selectProvider).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledTimes(1);
});

test('restored summaries keep clinical brackets and exact source actions without inline internal citations', async () => {
  const external = {
    ...reference,
    sourceKind: 'external_medical' as const,
    sourceId: 'MED:42515370',
    evidenceId: 'MED:42515370',
    locator: { originalUrl: 'https://europepmc.org/article/MED/42515370' },
  };
  const restored: DiseaseHypothesisAnalysis = {
    presentation: 'symptom_summary',
    hypotheses: [
      {
        ...analysis.hypotheses[0],
        // Historical prose uses old turn aliases; restored references have fresh identities.
        summary:
          '등록된 복용약이에요. [e20, e18, e19]\n측정값은 [120/80] mmHg예요.',
        uncertainty: '진단 코드 [E20]와 날짜 [2026-10-20]는 원문이에요.',
        missingData: ['기록 구간을 확인해요. [e20]'],
      },
      {
        ...analysis.hypotheses[0],
        title: '일반 문헌 설명',
        summary: '일반 문헌의 설명이에요. [MED:42515370]',
        supportingEvidence: [external],
        uncertainty: '',
        missingData: [],
      },
    ],
  };
  const onOpenSource = jest.fn();
  const onGenerate = jest.fn();
  await render(
    <DiseaseHypothesesScreen
      onBack={jest.fn()}
      onOpenSource={onOpenSource}
      onGenerate={onGenerate}
      restoredSummary={restored}
    />,
  );
  expect(
    await screen.findByText(
      '등록된 복용약이에요.\n측정값은 [120/80] mmHg예요.',
    ),
  ).toBeTruthy();
  expect(
    screen.getByText('진단 코드 [E20]와 날짜 [2026-10-20]는 원문이에요.'),
  ).toBeTruthy();
  expect(screen.getByText('일반 문헌의 설명이에요.')).toBeTruthy();
  expect(screen.getByText('• 기록 구간을 확인해요.')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('원문 근거 열기 · 건강 기록'));
  expect(onOpenSource).toHaveBeenCalledWith(reference);
  expect(
    screen.getByLabelText(
      '원문 근거 열기 · Europe PMC 문헌 · Europe PMC · 공개 의학 문헌',
    ),
  ).toBeTruthy();
  expect(restored.hypotheses[0].summary).toContain('[e20, e18, e19]');
  expect(onGenerate).not.toHaveBeenCalled();
});
