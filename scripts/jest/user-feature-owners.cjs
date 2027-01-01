'use strict';

const MAX_OWNERS = 40;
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
function fixtureAction(fiber, props, labels) {
  if (!labels.length || !Object.keys(props).some((key) => ACTION_HANDLER.test(key))) return false;
  for (const frame of fiber._debugStack?.stack?.split('\n') ?? []) {
    const source = /\/apps\/mobile\/([^():]+):\d+:\d+\)?$/.exec(frame.trim())?.[1];
    if (source && !source.startsWith('node_modules/')) {
      return /(?:^|\/)(?:__tests__|__mocks__|test-support|testSupport)\/|\.test\.[cm]?[jt]sx?$/.test(
        source,
      );
    }
  }
  return false;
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
    const frame = [owner ?? '', type ?? '', Object.keys(props).sort(), labels];
    if (fixtureAction(node, props, labels)) frame.push(true);
    owners.push(frame);
  }
  return owners;
}

/** Keep of the labels only which are texts of the catalog, because the others hold records. */
const withoutValues = (owners, isText) =>
  owners.map(([owner, type, props, labels, fixture]) => {
    const frame = [owner, type, props, labels.flatMap(([key, text]) => (isText(text) ? key : []))];
    if (fixture) frame.push(true);
    return frame;
  });

module.exports = { ACTION_HANDLER, LABELS, componentName, ownersOf, withoutValues };
