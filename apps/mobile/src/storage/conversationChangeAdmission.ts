import { mayBundleFacts } from '../memory/statementFacts';
import type { SqlExecutor } from '@orot/storage';
import { asksToRemember } from '../manualHistory/asksToRemember';
import {
  asksToCorrect,
  asksToFix,
  explicitlyAsksToEdit,
  isAbout,
  onlyAsks,
  removalInMessage,
  type NamedHow,
} from '../memory/conversationChangeRequest';
import {
  textToKeep,
  type ProposedConversationChange,
} from '../memory/conversationChangeText';
import { noteSubject } from '../memory/noteSubject';
import { saysTheSame } from '../memory/statementMeaning';
import {
  removedHere,
  type ConversationChangeBatch,
} from './conversationChangeBatch';
import { ambiguousPointedTarget } from './conversationChangeClarification';
import {
  listConversationChangeItems,
  type ConversationChangeItem,
} from './conversationChangeItems';
import { narrowStoredFact } from './conversationChangeRemainder';
import { shownInConversation } from './conversationChangeShown';
import {
  findChangeOrigins,
  type ConversationChangeSource,
} from './conversationChangeSources';
import { findChangeTarget, isShown } from './conversationChangeTarget';
import {
  conflictsWithProposal,
  requestedAction,
  requestedChangeScope,
  scopedChangeItems,
} from './conversationChangeTargetScope';

type Admitted =
  | { readonly status: 'nothing' }
  | { readonly status: 'refused'; readonly unclear?: boolean }
  | {
      readonly status: 'admitted';
      readonly item: ConversationChangeItem['item'];
      readonly action: 'save' | 'change' | 'forget';
      readonly target?: ConversationChangeItem;
      readonly text: string;
      readonly said?: string;
      readonly pointed?: boolean;
      readonly origin: { sessionId: string; requestId: string };
    };

const hasOwnText = ({ kind }: ConversationChangeItem) =>
  kind !== 'bookmark' && kind !== 'review';

const toItem = (how: ReturnType<typeof isAbout>): NamedHow =>
  how && how !== 'other' ? how : 'pointed';

export async function admitConversationChange(
  tx: SqlExecutor,
  source: ConversationChangeSource,
  change: ProposedConversationChange,
  automaticAllowed: boolean,
  verifiedFact?: string,
  batch?: ConversationChangeBatch,
): Promise<Admitted> {
  if (
    change.action === 'forget' &&
    !source.call?.batch &&
    (await removedHere(tx, source, change))
  )
    return { status: 'nothing' };
  const action = requestedAction(source.question);
  if (action && action !== change.action)
    return { status: 'refused', unclear: true };
  const original = await batch?.read(tx, change);
  const current = await listConversationChangeItems(
    tx,
    change.item,
    source.question,
  );
  let items =
    change.action === 'save'
      ? current
      : scopedChangeItems(source.question, original ?? current);
  const settled = async (how: NamedHow, item: ConversationChangeItem) => {
    if (how === 'named' || Boolean(source.call && change.target?.evidence))
      return true;
    const shown = await shownInConversation(tx, source);
    return (
      isShown(shown, item) &&
      (how !== 'pointed' ||
        !ambiguousPointedTarget(source.question, shown, items))
    );
  };
  const { item: proposed, inItsWords } =
    change.action === 'save'
      ? { item: undefined, inItsWords: (text: string) => text }
      : await findChangeTarget(tx, source, change, items);
  if (proposed && proposed !== 'several') {
    if (
      (action || explicitlyAsksToEdit(source.question)) &&
      conflictsWithProposal(original ?? current, proposed, change.target)
    )
      return { status: 'refused', unclear: true };
    if (batch?.applied(proposed)) return { status: 'nothing' };
    if (original && !batch?.stillCurrent(proposed, current))
      return { status: 'refused', unclear: true };
  }
  let request = inItsWords(source.question);
  if (proposed && proposed !== 'several' && change.action !== 'save') {
    const scope = requestedChangeScope(request, change.action, proposed, items);
    if (!scope) return { status: 'refused', unclear: true };
    request = scope.question;
    items = scope.items;
  }
  const narrowed =
    proposed === 'several'
      ? 'ambiguous'
      : narrowStoredFact(proposed, request, change.action === 'forget');
  const several = narrowed === 'ambiguous';
  let found = narrowed === 'ambiguous' ? undefined : narrowed;
  const originalIndex = found && items.findIndex(item => item.id === found?.id);
  if (found && originalIndex !== undefined && originalIndex >= 0)
    items[originalIndex] = found;
  if (change.action === 'forget') {
    const asked = removalInMessage(request, found, items);
    if (asked === 'none') return { status: 'nothing' };
    if (!found || asked === 'other' || !(await settled(asked, found)))
      return { status: 'refused', unclear: true };
    return {
      status: 'admitted',
      item: change.item,
      action: 'forget',
      target: found,
      text: '',
      pointed: asked === 'pointed',
      origin: source,
    };
  }
  if (several) return { status: 'refused', unclear: true };
  const fixes = change.action === 'change' && asksToFix(source.question);
  if (fixes && !found) return { status: 'refused', unclear: true };
  if (fixes && found && isAbout(request, found, items) === 'other')
    return { status: 'refused', unclear: true };
  if (found && !hasOwnText(found)) {
    if (fixes) return { status: 'refused' };
    found = undefined;
  }
  if (!found && !automaticAllowed) return { status: 'nothing' };
  const from = change.from?.trim() ?? '';
  for (const place of await findChangeOrigins(tx, source, from)) {
    const origin =
      place.requestId === source.requestId
        ? {
            ...place,
            question: inItsWords(place.question),
            from: inItsWords(place.from),
          }
        : place;
    const said =
      place.requestId === source.requestId ? request : origin.question;
    const about = found && isAbout(said, found, items);
    const how =
      about && about !== 'other'
        ? about
        : found && fixes
          ? toItem(isAbout(request, found, items))
          : undefined;
    const target = how && found;
    if (
      target &&
      !source.call &&
      origin.requestId !== source.requestId &&
      !asksToCorrect(source.question)
    )
      return { status: 'nothing' };
    if (target && !(await settled(how, target)))
      return { status: 'refused', unclear: true };
    if (target?.kind === 'appointment' || target?.kind === 'meal') {
      if (onlyAsks(said)) return { status: 'nothing' };
      return {
        status: 'admitted',
        item: change.item,
        action: 'change',
        target,
        text: change.text ?? '',
        said,
        origin,
      };
    }
    if (!target && !automaticAllowed) continue;
    const text = textToKeep(
      { ...change, from: origin.from },
      fixes ? said : origin.question,
      target?.text,
      asksToRemember(source.question),
      origin.requestId === source.requestId ? verifiedFact : undefined,
    );
    if (!text) continue;
    if (target && saysTheSame(text, target.text)) return { status: 'nothing' };
    const others =
      change.item === 'memory'
        ? [...current, ...(await listConversationChangeItems(tx, 'record'))]
        : current;
    if (
      !fixes &&
      others.some(
        item =>
          item.id !== target?.id &&
          !item.closed &&
          saysTheSame(item.text, text),
      )
    )
      return target
        ? {
            status: 'admitted',
            item: change.item,
            action: 'forget',
            target,
            text: '',
            origin,
          }
        : { status: 'nothing' };
    const subject = noteSubject(text);
    const older =
      target ??
      (change.item === 'memory' && !subject.startsWith('sentence:')
        ? current.find(
            item =>
              hasOwnText(item) &&
              !item.closed &&
              !mayBundleFacts(item.text) &&
              noteSubject(item.text) === subject,
          )
        : undefined);
    return {
      status: 'admitted',
      item: change.item,
      action: older ? 'change' : 'save',
      target: older,
      text,
      origin,
    };
  }
  return { status: 'refused' };
}
