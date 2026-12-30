import { hasConversationMemoryCommand } from './conversationHistoryIntent';

// "기억해?" asks what the AI remembers. "기록해" alone can be the person's own
// habit, so it needs its "for me" ending.
const forMe =
  '(?:줘요?|주세요|줄래요?|주겠어요?|주시겠어요|줄\\s*수\\s*있어요?|둬요?|두세요|놔요?|봐요?|봐줘요?|보세요)';
const korean = new RegExp(
  `(?:기억(?:해\\s*${forMe}|해(?=\\s*[.!。]|\\s*$)|하세요)|(?:저장|기록|메모)해\\s*${forMe})\\s*[.!?。？！]*(?:\\s|$)`,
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
