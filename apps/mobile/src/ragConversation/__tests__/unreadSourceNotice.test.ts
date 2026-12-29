// Synthetic coverage only: the app names unreadable sources itself.
import { t } from '../../i18n';
import {
  webSearchStatus,
  unreadSourceNames,
  withUnreadSourceNotice,
} from '../unreadSourceNotice';

const unavailable = (
  sourceKind: 'personal_record' | 'generated_artifact' | 'external_medical',
  gap: string,
) => ({
  sourceKind,
  searchedSourceIds: [],
  gaps: [gap],
  truncated: false,
  resultLimit: 1,
  returnedCount: 0,
  unavailable: true as const,
});

test('unreadable views and failed reads are named once in the app language', () => {
  expect(
    unreadSourceNames([
      unavailable('generated_artifact', 'prepared_visit_questions_unavailable'),
      unavailable('personal_record', 'overview_sleep_episode_unavailable'),
      unavailable('personal_record', 'overview_steps_unavailable'),
      unavailable('personal_record', 'local_read_unavailable'),
      // An ordinary gap is not an unread source.
      {
        ...unavailable('personal_record', 'next_appointment_none'),
        unavailable: undefined,
      },
    ]),
  ).toEqual(['한눈에 진료 질문', '한눈에 건강 지표', '개인 기록']);
});

test('only accepted answers receive the notice', () => {
  const coverage = [
    unavailable('personal_record', 'next_appointment_unavailable'),
  ];
  const answered = withUnreadSourceNotice(
    { status: 'answer', answer: '답변', citations: [] },
    coverage,
  );
  // Design-approved copy: one fixed sentence, then the names on the next line.
  expect(answered).toMatchObject({
    answer:
      '답변\n\n다음 출처는 읽지 못해 답변에 반영하지 못했어요.\n다음 확정 예약',
  });
  expect(withUnreadSourceNotice({ status: 'insufficient' }, coverage)).toEqual({
    status: 'insufficient',
  });
  expect(
    withUnreadSourceNotice(
      { status: 'answer', answer: '답변', citations: [] },
      [],
    ),
  ).toEqual({ status: 'answer', answer: '답변', citations: [] });
});

test('a failed web search changes the web status and is never named as literature', () => {
  const failed = unavailable('external_medical', 'external_read_unavailable');
  expect(unreadSourceNames([failed])).toEqual([]);
  const checkpoint = { initialSearchStatus: 'success' as const };
  expect(webSearchStatus({ checkpoint, coverage: [failed] })).toBe(
    'later_unavailable',
  );
  // Without a search inside the run, only a used web result makes it a later one.
  const used = {
    ...failed,
    searchedSourceIds: ['public-web'],
    gaps: [],
    returnedCount: 1,
    unavailable: undefined,
  };
  expect(webSearchStatus({ checkpoint: {}, coverage: [used, failed] })).toBe(
    'later_unavailable',
  );
  const paper = { ...used, searchedSourceIds: ['synthetic-literature'] };
  expect(webSearchStatus({ checkpoint: {}, coverage: [paper, failed] })).toBe(
    'unavailable',
  );
  expect(webSearchStatus({ checkpoint, coverage: [] })).toBe('success');
  // The first search already has a more exact notice of its own.
  expect(
    webSearchStatus({
      checkpoint: { initialSearchStatus: 'consent_required' },
      coverage: [failed],
    }),
  ).toBe('consent_required');
});

test('memories that were left out are stated once beside the answer', () => {
  const excluded = t('ragConversation.unreadSource.memoryPartlyExcluded');
  const read = {
    sourceKind: 'reviewed_memory' as const,
    searchedSourceIds: ['memory'],
    gaps: [],
    limitations: [excluded],
    truncated: false,
    selectionMethod: 'ranked_retrieval' as const,
    resultLimit: 8,
    returnedCount: 1,
  };
  expect(
    withUnreadSourceNotice(
      { status: 'answer', answer: '답변', citations: [] },
      [read, read],
    ),
  ).toMatchObject({ answer: `답변\n\n${excluded}` });
});
