import { hasConversationMemoryCommand } from './conversationHistoryIntent';

// "기억해?" asks what the AI remembers. "기록해" alone can be the person's own
// habit, so it needs its "for me" ending.
const forMe =
  '(?:줘요?|주세요|주라|줄래요?|줄까요?|주실래요?|주겠어요?|주시겠어요|(?:줄|주실)\\s*수\\s*있(?:어요?|나요|을까요)|둬요?|두세요|둘래요?|놔요?|놓으세요|봐요?|봐줘요?|보세요)';
const gently = '\\s*(?:(?:좀|꼭|잘)\\s*)*';
const ends = '(?=\\s*[.!。]|\\s*$)';
const keep = [
  `기억${gently}(?:해\\s*${forMe}|해(?:라)?${ends}|하세요|하렴)`,
  `(?:저장|기록|메모)${gently}해\\s*${forMe}`,
  `외워\\s*${forMe}`,
  `(?:잊지|까먹지)${gently}(?:마(?:라|세요|요)?${ends}|말(?:아\\s*${forMe}|고${ends}|아라|아요))`,
].join('|');
const korean = new RegExp(`(?:${keep})\\s*[.!?。？！]*(?:\\s|$)`, 'u');
const atEnd = new RegExp(
  `[\\s,]*(?:(?:이\\s*내용|이거|이걸|꼭|좀)(?:을|를)?\\s*)*(?:${keep}|(?:저장|기록)해)\\s*[.!?。？！]*$`,
  'u',
);
const english =
  /(?:^|[\s,])(?:please\s+)?(?:remember|save|keep)\s+(?:this|that|it|my)\b/iu;

/** Whether the person asks to keep something, typed or spoken. This never says
 * what to keep and never allows it: the checks of each text decide that. */
export const asksToRemember = (request: string) =>
  hasConversationMemoryCommand(request) ||
  korean.test(request) ||
  english.test(request);

/** A sentence without the request that ends it: "… 기억해 줘". */
export const withoutKeepRequest = (sentence: string) =>
  sentence.replace(atEnd, '');
