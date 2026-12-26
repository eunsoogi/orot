import {
  VisitQuestionCreateSchema,
  VisitQuestionGenerationSchema,
} from '@orot/domain';
import type { VisitQuestionGeneration } from '@orot/domain';
import type { RecordRepository } from '@orot/storage';
import { screen } from '@testing-library/react-native';
import { evidenceCaveatCopy } from '../../../nextVisitQuestions/copy';
import { appointment } from './persistenceFixtures';

/** Synthetic app-written lines about photos and meals a run did not use. */
export const photoNotice =
  '사진 1장(첨부 날짜 2026-12-01)을 반영하지 못했어요.';
export const mealNotice = '식단 기록 1건은 전송 동의가 없어 반영하지 않았어요.';
export const documentNotice =
  '검사일이 확인되지 않은 문서 1건도 근거로 썼어요. 최근 검사가 아닐 수 있으니 근거에서 문서를 확인해 주세요.';
/** The cited text of an imported document whose exam date is not confirmed. */
export const undatedDocumentText = `medical_document: ${JSON.stringify({
  title: 'synthetic-checkup.pdf',
  examDate: null,
  examDateStatus: 'unknown',
  lines: ['합성 검사 문장'],
})}`;
export const notedQuestionText = '합성 기록의 변화를 어떻게 확인할까요?';

const caveats = VisitQuestionGenerationSchema.shape.caveats.element.options;
/** Every kind that has a text; `truncated_results` has none on purpose. */
const shownCaveats = caveats.filter(caveat => caveat !== 'truncated_results');
/** All stored lines in the order that every place shows them. */
export const everyNoteLine = [
  documentNotice,
  photoNotice,
  mealNotice,
  ...shownCaveats.map(caveat => evidenceCaveatCopy[caveat]),
];

const digest = 'a'.repeat(64);
export const everyNote: VisitQuestionGeneration = {
  version: 1,
  caveats: [...caveats],
  notices: [photoNotice, mealNotice],
  sources: [
    {
      sourceKind: 'personal_record',
      sourceId: 'undated-document',
      evidenceId: 'undated-span',
      sourceDigest: digest,
      evidenceDigest: digest,
      examDateUnknown: true,
    },
  ],
};

/** Stores one reviewed question of the shared synthetic appointment. */
export function putNotedVisitQuestion(
  records: RecordRepository,
  generation: VisitQuestionGeneration,
) {
  const at = '2026-10-07T00:00:00.000Z';
  return records.put(
    'visit_question',
    VisitQuestionCreateSchema.parse({
      id: 'noted-question',
      effectiveAt: appointment.effectiveAt,
      recordedAt: at,
      ingestedAt: at,
      provenance: { origin: 'derived', sourceRecordIds: [appointment.id] },
      reviewState: {
        status: 'reviewed',
        reviewerId: 'local-user',
        reviewedAt: at,
      },
      kind: 'clarification',
      questionText: notedQuestionText,
      rationale: '합성 기록을 함께 살펴볼 수 있어요.',
      priority: 'routine',
      evidenceSpanIds: [],
      appointmentId: appointment.id,
      position: 1,
      generation,
    }),
  );
}

type Shown = { readonly children?: readonly unknown[] | null } | null;
const shownTexts = (node: unknown): readonly string[] =>
  typeof node === 'string'
    ? [node]
    : Array.isArray(node)
      ? node.flatMap(shownTexts)
      : ((node as Shown)?.children ?? []).flatMap(shownTexts);
/** How often the screen shows a line, also inside a longer text. Properties do
 * not count: the copy menu of a bubble holds the text of the bubble again. */
export const shownTimes = (line: string) =>
  shownTexts(screen.toJSON()).join('\n').split(line).length - 1;

/** Each line is one visible text element of its own, and the tree, which is
 * the order VoiceOver follows, holds the given lines in the given order. */
export function expectLinesInOrder(lines: readonly string[]) {
  const tree = JSON.stringify(screen.toJSON());
  const positions = lines.map(line => {
    expect(screen.getByText(line)).toBeVisible();
    return tree.indexOf(JSON.stringify(line));
  });
  expect(positions).not.toContain(-1);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
}
