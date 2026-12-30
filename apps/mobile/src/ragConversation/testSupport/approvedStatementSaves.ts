import { conversationToolIds as ids } from '../../conversationTools/conversationToolDeclarations';

const project = '저는 라일락 프로젝트의 표지를 수채화로 만들어요.';
/** What a person says and the save that the model then asks for. */
export const approvedStatementSaves = {
  current: {
    words: `${project} 이 내용을 기억해 줘.`,
    call: { name: ids.currentStatement, arguments: { statement: project } },
  },
  prior: {
    before: [project],
    words: '아까 한 이야기를 남겨 둘 수 있을까요?',
    call: { name: ids.priorStatement, arguments: { userMessage: project } },
  },
  history: {
    words: '작년에 수술을 받은 것 같아요.',
    call: {
      name: ids.statedMemory,
      arguments: { userMessage: '작년에 수술을 받은 것 같아요.' },
    },
  },
} as const;
