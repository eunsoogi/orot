import { ragConversationKo } from './ragConversation';

/** Presentation names only. Persisted template headings and route IDs keep their original meaning. */
export const generatedMaterialTitles = {
  possibilities: '질병 가능성',
  health_summary:
    ragConversationKo['ragConversation.conversation.healthSummary.title'],
  daily_report: '일일 요약',
  visit_questions: '진료 질문',
} as const;
