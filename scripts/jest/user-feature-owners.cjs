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
    owners.push([owner ?? '', type ?? '', Object.keys(props).sort(), labels]);
  }
  return owners;
}

/** Keep of the labels only which are texts of the catalog, because the others hold records. */
const withoutValues = (owners, isText) =>
  owners.map(([owner, type, props, labels]) => [
    owner,
    type,
    props,
    labels.flatMap(([key, text]) => (isText(text) ? key : [])),
  ]);

module.exports = { ACTION_HANDLER, LABELS, componentName, ownersOf, withoutValues };
