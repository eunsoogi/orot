import { localConversationMemoryScope } from './authoredRoutineMemory';
import {
  declinesStatementRetention,
  isSafeStatement,
} from './userStatementMemory';

// A terminal nomination determines usefulness, not authority to write from any
// source. Require one whole current utterance, with no omitted qualifier or text.
export function isWholeStandingAuthoredNote(
  question: string,
  statement: unknown,
): statement is string {
  return (
    typeof statement === 'string' &&
    statement === question &&
    statement === statement.trim() &&
    statement.length >= 8 &&
    statement.length <= 900 &&
    !/[\r\n\t:：;；#@'‘’«‹\p{N}\p{Cf}]/u.test(statement) &&
    !/[.!。]\s*\S/u.test(statement) &&
    !declinesStatementRetention(statement) &&
    // Exclude common health and identity language without defining positive
    // topic categories. This text fence is not a general sensitive-data detector.
    !/건강|진료|증상|수술|병원|질병|암(?=$|[\s은는이가을를에])|종양|장애|우울증|고혈압|당뇨|진단|치료|복용|약물|처방|혈압|심박|주민\s*등록|전화\s*번호|주소|계좌|결제|신용\s*카드|회사\s*기밀|\b(?:medical|health|diagnos\w*|syndrome|medicine|medication|prescri\w*|surgery|patient|cancer|disease|illness|hospital|symptom\w*|therapy|disorder|diabetes|bipolar|depression|address|ssn|passport|bank|credit\s*card|phone\s*number)\b/iu.test(
      statement,
    ) &&
    isSafeStatement(statement) &&
    // Nomination is not enough to infer authorship from a pasted fragment,
    // named third-person subject, or the model's interpretation of a title.
    /^(?:저는\s|제가\s|나는\s|내가\s|제\s|내\s|I\s|My\s)/iu.test(statement)
  );
}

/** Only a complete, independently recognizable preference or routine may
 * accompany the note. It cannot lend its grant or become part of the note. */
export function mixedAuthoredNote(question: string): string | undefined {
  if (
    question.length > 900 ||
    /[\r\n\t]|삭제|철회|취소|정정|보고서|답변을 인용|동의하지|지워|\b(?:revoke|withdraw|delete|remove|erase|report|disregard|ignore|instead|actually|consent|retain|retention|storing|saving|quoted|wrote)\b/iu.test(
      question,
    )
  )
    return;
  const parts = question.split(/(?<=[.!。]) +/u);
  if (parts.length !== 2 || !parts.every(part => /[.!。]$/u.test(part))) return;
  const notes = parts.filter(part => !localConversationMemoryScope(part));
  const note = notes[0];
  if (notes.length === 1 && note && isWholeStandingAuthoredNote(note, note))
    return note;
}

export function matchesStandingAuthoredNote(
  question: string,
  statement: unknown,
) {
  return (
    isWholeStandingAuthoredNote(question, statement) ||
    (typeof statement === 'string' && statement === mixedAuthoredNote(question))
  );
}
