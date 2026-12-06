// Synthetic coverage only: the app names unreadable sources itself.
import { t } from '../../i18n';
import {
  unreadSourceNames,
  withUnreadSourceNotice,
} from '../unreadSourceNotice';

const unavailable = (
  sourceKind: 'personal_record' | 'generated_artifact',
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
  ).toEqual([
    t('ragConversation.unreadSource.preparedVisit'),
    t('ragConversation.unreadSource.overviewMetric'),
    t('ragConversation.unreadSource.personalRecord'),
  ]);
});

test('only accepted answers receive the notice', () => {
  const coverage = [
    unavailable('personal_record', 'next_appointment_unavailable'),
  ];
  const answered = withUnreadSourceNotice(
    { status: 'answer', answer: '답변', citations: [] },
    coverage,
  );
  expect(answered).toMatchObject({
    answer: `답변\n\n${t('ragConversation.unreadSource.notice', {
      sources: t('ragConversation.unreadSource.nextAppointment'),
    })}`,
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
