import { screen } from '@testing-library/react-native';
import {
  VisitQuestionCreateSchema,
  type VisitQuestionGeneration,
} from '@orot/domain';
import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import {
  appointment,
  oldQuestion,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import {
  mealNotice,
  photoNotice,
  shownTimes,
} from '../../../agent/visitQuestions/testSupport/notedVisitQuestionFixture';
import { evidenceCaveatCopy } from '../../../nextVisitQuestions/copy';
import { savedRows } from './savedQuestionSaveFixture';

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;
export const a = '첫 번째 합성 질문을 확인할까요?';
export const b = '두 번째 합성 질문을 확인할까요?';
export const c = '세 번째 합성 질문을 확인할까요?';
const aOnly = evidenceCaveatCopy.public_search_failed;
export const bOnly = evidenceCaveatCopy.conflicting_records;
const shared = evidenceCaveatCopy.incomplete_coverage;
export const aNotice = '식단 기록 2건은 전송 동의가 없어 반영하지 않았어요.';
export const allNotes = [
  mealNotice,
  aNotice,
  photoNotice,
  shared,
  aOnly,
  bOnly,
];
export const retainedNotes = [mealNotice, aNotice, shared, aOnly];

export async function seed(f: Fixture) {
  const rows: readonly {
    id: string;
    text: string;
    generation: VisitQuestionGeneration;
  }[] = [
    {
      id: 'question-a',
      text: a,
      generation: {
        version: 1,
        caveats: ['incomplete_coverage', 'public_search_failed'],
        notices: [mealNotice, aNotice],
        sources: [],
      },
    },
    {
      id: 'question-b',
      text: b,
      generation: {
        version: 1,
        caveats: ['conflicting_records', 'incomplete_coverage'],
        notices: [photoNotice, mealNotice],
        sources: [],
      },
    },
    {
      id: 'question-c',
      text: c,
      generation: { version: 1, caveats: [], sources: [] },
    },
  ];
  for (const [index, row] of rows.entries())
    await f.records.put(
      'visit_question',
      VisitQuestionCreateSchema.parse({
        ...oldQuestion(row.id, appointment.id),
        provenance: { origin: 'derived', sourceRecordIds: [appointment.id] },
        kind: 'clarification',
        questionText: row.text,
        position: index + 1,
        generation: row.generation,
      }),
    );
  return orderedRows(f);
}
export async function orderedRows(f: Fixture) {
  return [...(await savedRows(f))].sort(
    (left, right) => left.position! - right.position!,
  );
}
export const showNotes = (lines: readonly string[]) => {
  for (const line of lines) {
    expect(screen.getByText(line)).toBeVisible();
    expect(shownTimes(line)).toBe(1);
  }
};
