// Synthetic data only.
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { syntheticDocumentVisitEvidence } from '../../medicalDocuments/testSupport/syntheticDocumentVisitEvidence';
import { t } from '../../i18n';
import { dateDisplayFormatter } from '../../i18n/dateDisplay';
import { nextVisitQuestionsCopy as copy } from '../copy';
import { QuestionCard } from '../QuestionCard';
import { SourceEvidenceSheet } from '../SourceEvidenceSheet';
import { questions, source, theme } from '../testSupport/fixtures';

const LABEL = 'synthetic-checkup.pdf · 검사일 2035-02-20 · 1쪽';

test('the card names a fresh document and keys repeated spans uniquely', async () => {
  const item = await syntheticDocumentVisitEvidence(
    '2035-02-20T00:00:00+09:00',
  );
  const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await render(
      <QuestionCard
        count={1}
        editable={false}
        index={0}
        onMove={() => undefined}
        onOpenSource={() => undefined}
        onRemove={() => undefined}
        onUpdate={() => undefined}
        question={{ ...questions[0]!, citations: [item, source, source] }}
        theme={theme}
        disabled={false}
      />,
    );
    expect(screen.getByText(LABEL)).toBeTruthy();
    expect(screen.getByTestId('next-visit-source-0-0')).toHaveProp(
      'accessibilityLabel',
      '근거 열기, synthetic-checkup.pdf, 검사일 2035-02-20, 1쪽',
    );
    // Other records keep their visible text as their name.
    const pills = within(screen.getByTestId('next-visit-sources-0'));
    expect(pills.getByRole('button', { name: '근거 보기 2' })).toBeEnabled();
    expect(pills.queryByTestId('next-visit-source-0-2')).toBeNull();
    await fireEvent.press(
      pills.getByRole('button', {
        name: t('ragConversation.conversation.moreEvidence', { count: 1 }),
      }),
    );
    expect(pills.getByRole('button', { name: '근거 보기 3' })).toBeEnabled();
    expect(
      errors.mock.calls.some(call => String(call[0]).includes('same key')),
    ).toBe(false);
  } finally {
    errors.mockRestore();
  }
});

test('the excerpt sheet shows document lines, never the raw envelope', async () => {
  const item = await syntheticDocumentVisitEvidence();
  await render(
    <SourceEvidenceSheet reference={item} theme={theme} onClose={() => {}} />,
  );
  const content = screen.getByTestId('next-visit-source-content');
  expect(content.props.children).toContain('LDL 콜레스테롤 162 mg/dL');
  expect(content.props.children).not.toContain('medical_document:');
  expect(content.props.children).not.toContain('{');
  expect(
    screen.getAllByText('synthetic-checkup.pdf · 검사일 미확인 · 1쪽'),
  ).toHaveLength(1);
  expect(
    screen.queryByText(new RegExp(copy.evidence.personalRecord)),
  ).toBeNull();
  expect(screen.queryByText(new RegExp(copy.evidence.noDate))).toBeNull();
});

test('the dated document sheet shows its calendar date without a generic timestamp', async () => {
  const item = await syntheticDocumentVisitEvidence(
    '2035-02-20T00:00:00+09:00',
  );
  await render(
    <SourceEvidenceSheet reference={item} theme={theme} onClose={() => {}} />,
  );
  expect(screen.getAllByText(LABEL)).toHaveLength(1);
  expect(
    screen.queryByText(new RegExp(copy.evidence.personalRecord)),
  ).toBeNull();
});

test('the non-document sheet still shows the generic source and local date and time', async () => {
  const formatted = dateDisplayFormatter('ko-KR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(source.effectiveTime!));
  await render(
    <SourceEvidenceSheet reference={source} theme={theme} onClose={() => {}} />,
  );
  expect(
    screen.getByText(`${copy.evidence.personalRecord} · ${formatted}`),
  ).toBeTruthy();
  expect(screen.getByTestId('next-visit-source-content').props.children).toBe(
    source.content,
  );
});
