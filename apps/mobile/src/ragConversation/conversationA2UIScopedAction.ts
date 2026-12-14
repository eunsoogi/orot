import type { ConversationA2UINode } from './conversationA2UI';
import { conversationA2UIComposedControl } from './conversationA2UIComposedControlState';
import { conversationA2UIComposedResetLabel } from './conversationA2UIComposedReset';
import type { createConversationA2UIInteractions } from './conversationA2UIInteractions';
import { localA2UIDraftResetAction } from './conversationA2UILocalDraft';
import { conversationA2UIFrameProse } from './conversationA2UIPresentation';
import { conversationA2UIFrameLimit } from './conversationA2UIWire';
import { id, keys, object } from './conversationA2UIWireValues';

export const scopedA2UIConversationAction = 'orot:conversation-action';

const maximumScopedActions = 4;

export interface ConversationA2UIScopedActionSpec {
  readonly buttonId: string;
  readonly labelId: string;
  readonly label: string;
}

export type ConversationA2UIActionEnvelope = NonNullable<
  ReturnType<
    NonNullable<
      ReturnType<typeof createConversationA2UIInteractions>
    >['consumeAction']
  >
>;

export interface ConversationA2UIScopedActionPayload {
  readonly action: ConversationA2UIActionEnvelope;
  readonly label: string;
}

const nodeActions = new WeakMap<
  ConversationA2UINode,
  ConversationA2UIScopedActionSpec
>();
const rootActions = new WeakMap<
  ConversationA2UINode,
  readonly ConversationA2UIScopedActionSpec[]
>();

export const conversationA2UIScopedAction = (node: ConversationA2UINode) =>
  nodeActions.get(node);

export const conversationA2UIScopedActionsFor = (root: ConversationA2UINode) =>
  rootActions.get(root);

export const hasConversationA2UIScopedActions = (root: ConversationA2UINode) =>
  rootActions.has(root);

/** Lower allowlisted scoped action Buttons to Columns around their exact Text
 * children so the ordinary validator still owns graph, budget and prose checks. */
export function projectConversationA2UIScopedActions(raw: unknown) {
  if (
    !Array.isArray(raw) ||
    raw.length !== 1 ||
    typeof raw[0] !== 'string' ||
    raw[0].length > conversationA2UIFrameLimit
  )
    return undefined;
  try {
    const message = object(JSON.parse(raw[0]) as unknown);
    const surface = object(message.createSurface);
    if (
      !Array.isArray(surface.components) ||
      Object.hasOwn(surface, 'dataModel')
    )
      return undefined;
    const rawButtons: { buttonId: string; labelId: string }[] = [];
    const seenButtons = new Set<string>();
    const seenLabels = new Set<string>();
    const components = surface.components.map((rawNode: unknown) => {
      const node = object(rawNode);
      if (node.component !== 'Button') return node;
      keys(node, ['id', 'component', 'child', 'action']);
      const action = object(node.action);
      keys(action, ['event']);
      const event = object(action.event);
      keys(event, ['name', 'context']);
      keys(object(event.context), []);
      if (event.name === localA2UIDraftResetAction) return node;
      if (
        event.name !== scopedA2UIConversationAction ||
        rawButtons.length >= maximumScopedActions
      )
        throw new Error('Unsupported scoped action.');
      const buttonId = id(node.id);
      const labelId = id(node.child);
      if (seenButtons.has(buttonId) || seenLabels.has(labelId))
        throw new Error('Duplicate scoped action target.');
      seenButtons.add(buttonId);
      seenLabels.add(labelId);
      rawButtons.push({ buttonId, labelId });
      return {
        id: buttonId,
        component: 'Column',
        children: [labelId],
      };
    });
    if (!rawButtons.length) return undefined;
    const nodes = surface.components.map(object);
    const actions: ConversationA2UIScopedActionSpec[] = rawButtons.map(
      ({ buttonId, labelId }) => {
        const labelNode = nodes.find(node => node.id === labelId);
        if (!labelNode || labelNode.component !== 'Text')
          throw new Error('Missing scoped action label.');
        const label = labelNode.text;
        if (
          typeof label !== 'string' ||
          label.length > 96 ||
          conversationA2UIFrameProse(label)?.length !== 1 ||
          /[<>\p{Cc}\p{Cf}]|(?:https?:|www\.)/iu.test(label)
        )
          throw new Error('Invalid scoped action label.');
        return { buttonId, labelId, label };
      },
    );
    return {
      actions,
      frames: [
        JSON.stringify({
          ...message,
          createSurface: { ...surface, components },
        }),
      ],
    };
  } catch {
    // Rejecting any invalid action leaves the entire optional surface as plain prose.
    return undefined;
  }
}

/** Bind scoped actions only to reachable validated nodes of this live surface.
 * Archives and restored trees never inherit these in-memory bindings. */
export function bindConversationA2UIScopedActions(
  root: ConversationA2UINode,
  actions: readonly ConversationA2UIScopedActionSpec[],
) {
  if (!actions.length) return false;
  const expected = new Map(actions.map(action => [action.buttonId, action]));
  const matches = new Map<
    ConversationA2UINode,
    ConversationA2UIScopedActionSpec
  >();
  function visit(node: ConversationA2UINode) {
    const spec = expected.get(node.id);
    if (
      spec &&
      node.component === 'Column' &&
      node.children.length === 1 &&
      node.children[0]?.component === 'Text' &&
      node.children[0].id === spec.labelId &&
      node.children[0].text === spec.label &&
      !conversationA2UIComposedControl(node) &&
      !conversationA2UIComposedResetLabel(node)
    )
      matches.set(node, spec);
    if (node.component === 'Tabs') node.tabs.forEach(tab => visit(tab.child));
    else if ('children' in node) node.children.forEach(visit);
  }
  visit(root);
  if (matches.size !== actions.length) return false;
  for (const [node, spec] of matches) nodeActions.set(node, spec);
  rootActions.set(root, actions);
  return true;
}
