// Which request owns a report error later on. Synthetic questions only.
import { t } from '../../i18n';
import { createEmptyConversation } from '../conversationEmptySession';
import { prepareConversationRequest } from '../conversationRequestStart';

const session = {
  ...createEmptyConversation(1),
  entryIntent: 'possibilities' as const,
};
const intentOf = (
  ...rest: [string?, boolean?, { text: string; editRevision: number }?]
) => {
  let id = 100;
  const draft = rest[2]?.text ?? 'Synthetic draft';
  return prepareConversationRequest({ ...session, draft }, () => id++, ...rest)
    ?.request.requestIntent;
};

test('only the question that asks for the report owns it in a report conversation', () => {
  expect(intentOf(t('conversationIntent.possibilities'))).toBe('possibilities');
  expect(intentOf()).toBe('conversation');
  const file = { text: 'Synthetic file question', editRevision: 0 };
  expect(intentOf(file.text, false, file)).toBe('conversation');
});
