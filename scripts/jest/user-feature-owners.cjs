'use strict';

const MAX_OWNERS = 40;
const originOf = new WeakMap();
const fixtureOrigins = new WeakMap();
/** Properties that make an element a control. */
const ACTION_HANDLER =
  /^on(?:Press|Click|Change|ChangeText|EndEditing|ValueChange|AccessibilityAction|Refresh|\w+(?:Press|Choice|Action|Select|Toggle|Pick))$/;

/** Properties that a control is read by, the one that counts first. */
const LABELS = ['accessibilityLabel', 'label', 'title', 'placeholder'];

const componentName = ({ type }) => {
  const inner = type?.type ?? type?.render ?? type;
  return typeof inner === 'function' ? (type.displayName ?? inner.displayName ?? inner.name) : null;
};

/**
 * React records where JSX or createElement was called. The first app frame distinguishes a
 * product control from a button supplied by a test callback running inside a product component.
 */
function fixtureAction(stack) {
  if (!stack) return false;
  if (fixtureOrigins.has(stack)) return fixtureOrigins.get(stack);
  let fixture = false;
  for (const frame of stack.stack?.split('\n') ?? []) {
    const source = /\/apps\/mobile\/([^():]+):\d+:\d+\)?$/.exec(frame.trim())?.[1];
    if (source && !source.startsWith('node_modules/')) {
      fixture =
        /(?:^|\/)(?:__tests__|__mocks__|test-support|testSupport)\/|\.test\.[cm]?[jt]sx?$/.test(
          source,
        );
      break;
    }
  }
  fixtureOrigins.set(stack, fixture);
  return fixture;
}

/**
 * The components that created a host element, from the inside out: each with the element that it
 * created, the names of the properties that it set and the labels among them.
 */
function ownersOf(fiber) {
  const owners = [];
  for (let node = fiber; node?._debugOwner && owners.length < MAX_OWNERS; node = node._debugOwner) {
    const type = typeof node.type === 'string' ? node.type : componentName(node);
    const props = node.memoizedProps ?? node.pendingProps ?? {};
    const labels = LABELS.filter((key) => props[key]).map((key) => [key, String(props[key])]);
    const owner = componentName(node._debugOwner);
    const keys = Object.keys(props).sort();
    const frame = [owner ?? '', type ?? '', keys, labels];
    // Keep stack objects out of the deduplication key and resolve them only for unnamed actions.
    if (node._debugStack && labels.length && keys.some((key) => ACTION_HANDLER.test(key)))
      originOf.set(frame, node._debugStack);
    owners.push(frame);
  }
  return owners;
}

/** Keep of the labels only which are texts of the catalog, because the others hold records. */
const withoutValues = (owners, isText) =>
  owners.map((entry) => {
    const [owner, type, props, labels] = entry;
    const frame = [owner, type, props, labels.flatMap(([key, text]) => (isText(text) ? key : []))];
    if (fixtureAction(originOf.get(entry))) frame.push(true);
    return frame;
  });

module.exports = { ACTION_HANDLER, LABELS, componentName, ownersOf, withoutValues };
