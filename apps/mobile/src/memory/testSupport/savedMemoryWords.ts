import { questionText } from './savedVisitQuestionFixture';

/** Words that occur in one saved item only, so a lookup result can be traced
 * to it. A model never sees these IDs, only the text. */
export const savedMemoryWords = {
  confirmedHistory: '2019년에 합성 충수염 수술을 받았어요.',
  typedHistory: '합성 고혈압 진단',
  statement: '저는 재즈 음악을 좋아해요.',
  reviewedQuestions: '이 기록을 진료에서 어떻게 확인하면 좋을까요?',
  rememberedStatement: '라일락 프로젝트의 데모는 매주 금요일이에요.',
  replyPreference: 'For future replies, I prefer concise answers.',
  routine: '매일 피아노를 연습해요.',
  routineAndStatement: '저는 매일 책을 읽어요.',
  unavailable: 'Synthetic review without a verifiable parent',
  dailyReport: 'Original report',
  healthSummary: 'Synthetic health summary text',
  healthSummarySection: 'Synthetic health summary section text',
  possibilities: 'Synthetic standalone possibility text',
  conversationPossibilities: 'Synthetic section 1.',
  visitQuestions: questionText,
  typedAnswer: 'Synthetic stored answer',
  callAnswer: 'Synthetic heard answer',
} as const;
