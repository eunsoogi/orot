import { t } from '../../../i18n';
import { conversationTransmissionCopy } from '../conversationTransmissionDisclosure';
import { disclosureNoticeLine, groupDisclosure } from '../disclosureGroups';
import { inferenceConsentCopy } from '../inferenceConsentCopy';
import type {
  DisclosureKind,
  DisclosureParagraph,
} from '../settingsDisclosureSummary';
import {
  tallestConsent,
  voiceToolsConsent,
} from '../testSupport/tallestConsent';

// The line with the call audio needs its recipient; callRowTargets.test.tsx covers it.
type PlainKind = Exclude<DisclosureKind, 'call-audio'>;
const of = (...kinds: PlainKind[]): DisclosureParagraph[] =>
  kinds.map(kind => ({ kind, text: `전문 ${kind}` }));
const grouped = (paragraphs: readonly DisclosureParagraph[]) =>
  groupDisclosure({ paragraphs, modelId: 'synthetic-model' });
const lines = (...kinds: PlainKind[]) =>
  grouped(of(...kinds)).map(({ title, line }) => [title, line]);

test('a consent with everything has the six confirmed rows in order', () => {
  expect(
    groupDisclosure(tallestConsent(true)).map(({ title, line }) => [
      title,
      line,
    ]),
  ).toEqual([
    [
      '대화와 기록',
      '질문과 대화, 선택한 건강 기록, 기억, 진료 예약, 녹음 전사문 등',
    ],
    ['식단 기록', '식사 시각, 끼니, 메뉴 이름을 글로만 보내요'],
    [
      '사진',
      '대화에 보낸 사진, 보고서에 쓰는 사진, 식단 사진, 고른 날짜의 사진. 사진에 보이는 사람, 장소, 글자도 전송돼요. 이용료가 늘 수 있어요.',
    ],
    [
      '파일',
      '선택한 PDF, TXT 파일에서 뽑은 본문과 질문 (원본은 보내지 않아요)',
    ],
    ['검색', '검색어만 보내요: 공개 웹, Europe PMC 의학 문헌'],
    [
      '캘린더',
      '일정 제목과 시간만 OpenAI API(GPT-6-Luna)에 보내요 (진료 일정 분류용)',
    ],
  ]);
});

test.each<[PlainKind[], string]>([
  [
    ['call-tools'],
    '통화 중 질문과 대화, 선택한 건강 기록, 진료 예약과 기록, 기억 등',
  ],
  [
    ['sent-photos'],
    '대화에 보낸 사진. 사진에 보이는 사람, 장소, 글자도 전송돼요.',
  ],
  [
    ['report-photos'],
    '보고서에 쓰는 사진. 사진에 보이는 사람, 장소, 글자도 전송돼요.',
  ],
  [
    ['meal-photos'],
    '식단 사진. 사진에 보이는 사람, 장소, 글자도 전송돼요. 이용료가 늘 수 있어요.',
  ],
  [
    ['day-photos'],
    '고른 날짜의 사진. 사진에 보이는 사람, 장소, 글자도 전송돼요. 이용료가 늘 수 있어요.',
  ],
  [['file'], '선택한 PDF, TXT 파일 원본과 질문'],
  [['web'], '검색어만 보내요: 공개 웹'],
  [['medical'], '검색어만 보내요: Europe PMC 의학 문헌'],
])('the line of %j names only those kinds', (kinds, line) => {
  expect(lines(...kinds).map(([, text]) => text)).toEqual([line]);
});

test('both call lines name the visit data that the full text names', async () => {
  const call = groupDisclosure(await voiceToolsConsent())[0]!.line;
  const { text } = conversationTransmissionCopy('live-local-tools').paragraph;
  expect(text).toMatch(/진료 예약.*진료 기록/);
  for (const line of [call, lines('call-tools').flat().join(' ')])
    expect(line).toContain('진료 예약과 기록');
});

test('every combination keeps every full text exactly once', () => {
  const kinds: PlainKind[] = [
    'conversation',
    'meal-records',
    'sent-photos',
    'report-photos',
    'meal-photos',
    'day-photos',
    'file',
    'web',
    'medical',
    'calendar',
  ];
  for (let mask = 1; mask < 2 ** kinds.length; mask += 1) {
    const held = of(
      ...kinds.filter((_, bit) => Math.floor(mask / 2 ** bit) % 2 === 1),
    );
    const shown = grouped(held).flatMap(({ texts }) => texts);
    expect([...shown].sort()).toEqual(held.map(({ text }) => text).sort());
  }
});

test('a short call scope is its own line, and an unknown notice has no line', () => {
  const text = t('modelSettings.liveVoiceConsentScope');
  expect(grouped([{ kind: 'call-only', text }])).toEqual([
    { id: 'conversation', title: '대화와 기록', line: text, texts: [] },
  ]);
  expect(disclosureNoticeLine(t('modelSettings.consentContinuing'))).toBe(
    '계속 적용돼요. 모델 설정에서 철회할 수 있어요.',
  );
  expect(
    disclosureNoticeLine(t('modelSettings.liveResponsesConsentNotice')),
  ).toBe(
    'API 사용료가 따로 발생할 수 있어요. 기능별 모델의 통합 동의에서 지울 수 있어요.',
  );
  expect(disclosureNoticeLine('새 안내')).toBeUndefined();
});

test('the consent before one request uses the same titles over its own categories', () => {
  const { groups } = inferenceConsentCopy({
    providerId: 'synthetic',
    recipient: 'Synthetic',
    consentScope: {
      purpose: 'record_conversation',
      dataCategories: [
        'health_records',
        'public_web_results',
        'meal_records',
        'conversation',
        'calendar_title_time',
      ],
      policyVersion: 'synthetic',
    },
  } as unknown as Parameters<typeof inferenceConsentCopy>[0]);
  expect(groups.map(({ title, line }) => [title, line])).toEqual([
    ['대화와 기록', '건강, 복약, 활동, 수면, 증상 기록, 질문과 대화'],
    [
      '식단 기록',
      '식단 기록(식사 시각, 끼니, 메뉴 이름만 전송하며 식단 사진은 제외)',
    ],
    ['검색', '공개 웹검색 자료'],
    ['캘린더', '향후 1년의 일정 제목과 시각'],
  ]);
});
