import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { EvidenceCoverage } from '@orot/agent-runtime';
import { usedPhotoLines } from '../../aiFeatures/integration/diseaseConversationEvidence';
import { publicSearchNotice } from '../../aiFeatures/integration/defaultPublicSearch';
import {
  conversationPhotoExclusion,
  type PhotoOmissionReason,
} from '../../healthEvidence/analysisExclusions';
import { t } from '../../i18n';
import {
  answerNotice,
  answerNoticeKeys,
  isAnswerWithNotices,
  withAnswerNotice,
  type AnswerNotice,
  type AnswerNoticeKey,
} from '../answerNotices';
import { withUnreadSourceNotice } from '../unreadSourceNotice';

const answer = '합성 답변이에요.';
const accepts = (...below: readonly string[]) =>
  isAnswerWithNotices([answer, ...below].join('\n\n'), answer);
const photoLine = (date: string, count: number) =>
  answerNotice('evidenceSource.usedConversationPhotos', {
    line: t('evidenceSource.usedConversationPhoto', {
      label: t('evidenceSource.conversationImage', { date }),
      count,
    }),
  });

/** Notices with values, as the app writes them. The others have fixed text. */
const filled: Partial<Record<AnswerNoticeKey, AnswerNotice>> = {
  'ragConversation.unreadSource.notice': answerNotice(
    'ragConversation.unreadSource.notice',
    { sources: t('ragConversation.unreadSource.personalRecord') },
  ),
  'evidenceSource.usedConversationPhotos': photoLine('2035-01-01', 2),
  'evidenceSource.mealNotUsed': answerNotice('evidenceSource.mealNotUsed', {
    count: 12,
  }),
};
for (const key of [
  'evidenceSource.conversationPhotos',
  'evidenceSource.conversationAttachments',
] as const)
  filled[key] = answerNotice(key, {
    count: 3,
    dates: '2035-01-01, 2035-01-02',
    reason: t('evidenceSource.photoOmitted.budget'),
  });
const shown = (key: AnswerNoticeKey) =>
  filled[key] ?? (t as (name: AnswerNoticeKey) => string)(key);

test.each(answerNoticeKeys)('recognizes %s below an answer', key => {
  // A new notice with values needs an example above.
  expect(shown(key)).not.toMatch(/\{\w+\}/u);
  expect(accepts(shown(key))).toBe(true);
});

test('recognizes every notice together', () => {
  expect(accepts(...answerNoticeKeys.map(shown))).toBe(true);
});

describe('recognizes what each writer adds', () => {
  const coverage = (sourceKind: string, gap: string) =>
    ({
      sourceKind,
      gaps: [gap],
      unavailable: true,
      returnedCount: 0,
      searchedSourceIds: [],
    }) as unknown as EvidenceCoverage;

  test('unread sources', () => {
    const outcome = withUnreadSourceNotice(
      { status: 'answer', answer, citations: [] },
      [
        coverage('generated_artifact', 'prepared_visit_questions_unavailable'),
        coverage('generated_artifact', 'overview_health_summary_unavailable'),
        coverage('generated_artifact', 'overview_possibility_unavailable'),
        coverage('generated_artifact', 'overview_daily_report_unavailable'),
        coverage('personal_record', 'overview_steps_unavailable'),
        coverage('personal_record', 'next_appointment_unavailable'),
        coverage('personal_record', 'local_read_unavailable'),
        coverage('reviewed_memory', 'local_read_unavailable'),
        {
          ...coverage('generated_artifact', 'local_read_unavailable'),
          limitations: [t('ragConversation.unreadSource.memoryPartlyExcluded')],
        },
      ],
    );
    expect(outcome.answer.split('\n\n')).toHaveLength(3);
    expect(isAnswerWithNotices(outcome.answer, answer)).toBe(true);
  });

  test.each([
    'empty',
    'unavailable',
    'later_unavailable',
    'consent_required',
    'cancelled',
  ] as const)('public search: %s', status => {
    expect(accepts(publicSearchNotice(status))).toBe(true);
  });

  test.each([1, 2, 3, 5])('photos left out on %i dates', async days => {
    const reasons: PhotoOmissionReason[] = [
      'missing',
      'permission',
      'unsupported',
      'unavailable',
      'budget',
      'unreadable',
    ];
    for (const unit of ['photos', 'attachments'] as const) {
      const line = await conversationPhotoExclusion(
        { kind: 'possibilities', mode: 'new' },
        () => ({
          unit,
          count: days,
          attachmentDates: Array.from(
            { length: days },
            (_, day) => `2035-01-0${day + 1}`,
          ),
        }),
        reasons.slice(0, days + 1),
      );
      expect(accepts(line!)).toBe(true);
    }
  });

  test('used photos', () => {
    const source = {
      id: 'image-1',
      replyId: 'reply',
      position: 1,
      label: t('evidenceSource.conversationImage', { date: '2035-01-01' }),
      submittedAt: '2035-01-01T03:00:00.000Z',
    };
    const [line] = usedPhotoLines({ sources: [source, source] });
    expect(
      accepts(
        answerNotice('evidenceSource.usedConversationPhotos', { line: line! }),
      ),
    ).toBe(true);
  });
});

test.each([
  [
    'a value that the app never writes',
    filled['ragConversation.unreadSource.notice']!.replace(
      /\n.*$/u,
      '\n사실은 복용 약이 없어요.',
    ),
  ],
  [
    'a photo line with other words',
    '이 결과에 참고한 사진: 사실은 복용 약이 없어요.',
  ],
  [
    'words after a notice',
    `${shown('ragConversation.literature.historicalEvidence')} 정말이에요.`,
  ],
  [
    'a notice in another language',
    'This answer uses the record as it was written.',
  ],
  [
    'a text of the app that is not a notice',
    t('ragConversation.history.allShown'),
  ],
])('does not recognize %s', (_, below) => {
  expect(accepts(below)).toBe(false);
});

test('compares the answer itself without any tolerance inside it', () => {
  const notice = answerNotice('ragConversation.literature.historicalEvidence');
  const saved = withAnswerNotice('첫 줄.\n\n둘째 줄. ', notice);
  expect(isAnswerWithNotices(saved, '첫 줄.\n\n둘째 줄. ')).toBe(true);
  expect(isAnswerWithNotices(saved, '첫 줄.\n둘째 줄.')).toBe(false);
  expect(isAnswerWithNotices(saved, '첫 줄.')).toBe(false);
  expect(isAnswerWithNotices(notice, '')).toBe(false);
});

test('an unlisted text cannot be written as a notice', () => {
  // @ts-expect-error The list decides which texts are notices.
  const unlisted = answerNotice('ragConversation.history.allShown');
  expect(accepts(unlisted)).toBe(false);
});

// `withAnswerNotice` takes only listed notices. Text joined to an answer in any
// other way would skip that check, and the next turn could not recognize it.
test('no other code joins a text to an answer', () => {
  const root = join(__dirname, '../..');
  const joins =
    /[aA]nswer\}(?:\\n)+\$\{|[aA]nswer\s*\+\s*['"`]\\n|[aA]nswer\.concat\(/u;
  expect('`${outcome.answer}\\n\\n${text}`').toMatch(joins);
  const found = [
    'ragConversation',
    'conversationTools',
    'aiFeatures/integration',
  ].flatMap(folder =>
    readdirSync(join(root, folder))
      .filter(name => /\.tsx?$/u.test(name) && !/\.test\.tsx?$/u.test(name))
      .filter(name =>
        joins.test(readFileSync(join(root, folder, name), 'utf8')),
      )
      .map(name => `${folder}/${name}`),
  );
  expect(found).toEqual([]);
});
