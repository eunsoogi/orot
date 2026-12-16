import { ragConversationKo } from './ragConversation';

/** Presentation names only. Persisted template headings and route IDs keep their original meaning. */
export const generatedMaterialTitles = {
  possibilities: '질병 가능성',
  health_pattern: '건강 패턴 찾기',
  health_summary:
    ragConversationKo['ragConversation.conversation.healthSummary.title'],
  daily_report: '일일 요약',
  visit_questions: '진료 질문',
} as const;

/** Imperative labels for the retained Conversation entry buttons. */
export const generatedMaterialRequestLabels = {
  possibilities: `${generatedMaterialTitles.possibilities} 요청하기`,
  health_summary: `${generatedMaterialTitles.health_summary}하기`,
  daily_report: `${generatedMaterialTitles.daily_report} 요청하기`,
} as const;
