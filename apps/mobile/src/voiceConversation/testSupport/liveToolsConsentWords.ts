import type { RecordKind } from '@orot/storage';
import { modelSettingsKo } from '../../i18n/modelSettings';
import type { SavedMemoryKind } from '../../memory/testSupport/savedMemoryKinds';

/** The sentence of the voice tools agreement that lists what a call sends,
 * and the lines after it that say what it never sends or does. */
export const [liveToolsConsentSentence = '', ...liveToolsConsentLimits] =
  modelSettingsKo['modelSettings.liveConversationToolsTransmission'].split(
    '\n',
  );

const healthRecord = '선택한 건강 기록';
const documentText = '가져온 의료 문서에서 읽은 텍스트';
const transcript = '녹음 전사문';
const memory = '검토한 기억';
const conversation = '이전 대화';
const generated = '생성 결과';

/** The words that name each stored record kind a lookup can return. A new
 * kind does not compile, and fails the agreement test, until it has a row. */
export const recordConsentWords: Record<RecordKind, readonly string[]> = {
  health_observation: [healthRecord],
  symptom_entry: [healthRecord],
  medication_definition: [healthRecord],
  medication_assertion: [healthRecord],
  dose_event: [healthRecord],
  // A note the person wrote beside their records, or a document excerpt.
  evidence_span: [healthRecord, documentText],
  // Returned only as the title of what was read from it.
  source_record: [documentText, transcript],
  transcript_segment: [transcript],
  visit_question: [memory],
  appointment: ['진료 예약과 캘린더 일정 제목'],
  encounter: ['진료 기록과 요약'],
  visit_brief: ['진료 기록과 요약'],
  visit_question_record: ['진료에서 받은 답'],
};

/** The same for each kind of saved memory and saved result. */
export const memoryConsentWords: Record<SavedMemoryKind, readonly string[]> = {
  'memory preference': [memory, conversation],
  'memory task_context': [memory, conversation],
  'memory reviewed_interaction': [memory],
  'memory unavailable': [memory],
  'history typed': [memory],
  'history confirmed': [memory],
  'history local statement': [memory],
  'history automatic note': [memory, conversation],
  'link daily_report': [generated],
  'link health_summary': [generated],
  'link health_summary_section': [generated],
  'link disease_possibilities': [generated],
  'link conversation_disease_possibilities': [conversation],
  'link visit_questions': [conversation],
  'link answer': [conversation],
};

export const researchConsentWords = ['저장해 둔 연구 자료'] as const;
