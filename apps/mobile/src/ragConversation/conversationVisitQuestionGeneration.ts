import { VisitQuestionGenerationSchema } from '@orot/domain';
import {
  questionListNotes,
  type NotesSource,
  type QuestionListNotes,
} from '../nextVisitQuestions/questionListNotes';

/** What a retained turn keeps of the generation of its new questions, within
 * the limits of a saved question. The turn already stores the sources, and the
 * mark for undated documents follows from the stored citation text. */
const StoredGenerationSchema = VisitQuestionGenerationSchema.pick({
  version: true,
  caveats: true,
  notices: true,
});

/** The stored field of a new turn. It stands next to `visitQuestions`, because
 * earlier versions refuse a turn with an unknown field inside that value. It is
 * also written without any note: a turn without the field was made before. */
export function visitQuestionGenerationField(generation?: NotesSource) {
  if (!generation) return {};
  const { caveats, localNotices } = questionListNotes(generation);
  const stored = StoredGenerationSchema.safeParse({
    version: 1,
    caveats,
    ...(localNotices.length ? { notices: localNotices.slice(0, 4) } : {}),
  });
  // Notes outside the limits never cost the person the questions themselves.
  return stored.success ? { visitQuestionGeneration: stored.data } : {};
}

/** Undefined for a turn made before the field, for damaged data and for a
 * version this app does not know. The questions stay readable in each case. */
export function readVisitQuestionGeneration(artifact: {
  readonly visitQuestionGeneration?: unknown;
}): QuestionListNotes | undefined {
  const stored = StoredGenerationSchema.safeParse(
    artifact.visitQuestionGeneration,
  );
  return stored.success
    ? questionListNotes({
        caveats: stored.data.caveats,
        localNotices: stored.data.notices,
      })
    : undefined;
}
