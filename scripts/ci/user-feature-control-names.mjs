// Names the controls that have neither an identifier nor a fixed text, such as a row that is read by
// the words of its record. The recorder keeps which components created such a control. This finds the
// same element in the source and names it by its component and by what the source calls its label, as
// in `<MealFoodResultRow title, company>`, so that moving lines keeps the name.

import { createRequire } from 'node:module';

const { LABELS } = createRequire(import.meta.url)('../jest/user-feature-owners.cjs');
const isGiven = ({ kind }) => kind === 'given';
// Source expressions can contain template delimiters. The inventory stores names inside code spans.
const namesOf = (leaves) => leaves.map(({ name }) => name.replaceAll(String.fromCharCode(96), ''));
const groupBy = (items, keyOf) => {
  const groups = new Map();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
};

/** The label of an element: its own, or the properties in `via` that its component shows. */
function labelOf(element, via) {
  if (!via) return element;
  const parts = via.map(element.property);
  return {
    words: parts.flatMap(({ words }) => words),
    leaves: parts.flatMap(({ leaves }) => leaves),
  };
}
/** The label properties of an element that hold only texts of the catalog. */
const textProperties = ({ keys, property }) =>
  LABELS.filter((key) => {
    const leaves = keys.includes(key) ? property(key).leaves : [];
    return leaves.length > 0 && leaves.every(({ kind }) => kind === 'text');
  });
const placesOf = (elements) => elements.map(({ place }) => place).join(' and ');

/** The properties that a label takes from the caller, when nothing else in it is personal data. */
const givenBy = ({ leaves }) =>
  leaves.some(isGiven) && leaves.every(({ kind }) => kind !== 'data')
    ? namesOf(leaves.filter(isGiven))
    : null;

/**
 * Give a name to every element of the app that can be such a control. The result maps each element to
 * its name; `unreadable` tells of those whose name would be empty or that of another control.
 */
export function nameControls(elements) {
  const byType = groupBy(elements, ({ type }) => type);
  const components = new Set(elements.map(({ owner }) => owner));
  const labels = new Map();
  const queue = elements
    .filter(
      (item) =>
        item.isControl &&
        !item.hasIdentifier &&
        (!components.has(item.type) || item.words.length > 0),
    )
    .map((element) => ({ element, via: null }));
  const seen = new Map();
  for (const { element, via } of queue) {
    const ways = seen.get(element) ?? new Set();
    if (ways.has(String(via))) continue;
    seen.set(element, ways.add(String(via)));
    const label = labelOf(element, via);
    // This caller shows nothing of its own, such as a list row without a summary.
    if (via && !label.leaves.length && !element.isControl) continue;
    const given = givenBy(label);
    if (given)
      for (const caller of byType.get(element.owner) ?? [])
        if (!caller.hasIdentifier) queue.push({ element: caller, via: given });
    if (!given || label.leaves.some(({ kind }) => kind === 'text'))
      labels.set(element, {
        words: [...new Set([...(labels.get(element)?.words ?? []), ...namesOf(label.words)])],
        isFixed:
          (labels.get(element)?.isFixed ?? true) &&
          label.leaves.length > 0 &&
          label.leaves.every(({ kind }) => kind === 'text'),
      });
  }
  const names = new Map();
  const unreadable = [];
  // An explicit catalog label still names the control when it goes through a shared wrapper.
  const isFixed = (element) =>
    (element.leaves.length > 0 && element.leaves.every(({ kind }) => kind === 'text')) ||
    labels.get(element).isFixed;
  const wordsOf = (element) => labels.get(element).words;
  // The type and then the action join the name only where the label does not tell controls apart.
  const forms = [
    (element) => wordsOf(element).length > 0 && [element.owner],
    (element) => [element.owner, element.type],
    (element) => [element.owner, element.type],
  ].map((partsOf, at) => (element) => {
    const parts = partsOf(element);
    const name = parts && `<${[...parts, wordsOf(element).join(', ')].join(' ').trim()}>`;
    return name && at === 2 ? `${name} → ${namesOf(element.action).join(', ')}` : name;
  });
  let rest = [...labels.keys()];
  for (const [at, nameOf] of forms.entries()) {
    const groups = groupBy(rest, nameOf);
    rest = [];
    for (const [name, same] of groups) {
      const isLast = at === forms.length - 1;
      if (name && (same.length === 1 || isLast)) for (const item of same) names.set(item, name);
      else rest.push(...same);
      // The same label and action in two places is one control that is drawn in two layouts.
      if (isLast && same.some(({ action }) => !action.length))
        unreadable.push(`the control at ${placesOf(same)}`);
    }
  }
  const personal = [...names.keys()].filter((element) => !isFixed(element));
  const looks = (item) => [item.owner, item.type, item.keys, '', textProperties(item)].join();
  for (const same of groupBy(personal, looks).values())
    if (new Set(same.map((element) => names.get(element))).size > 1)
      unreadable.push(`the difference between the controls at ${placesOf(same)}`);
  return { names, unreadable, isFixed };
}

/**
 * Build a function that names a recorded control by the components that created it, from the inside
 * out, each as `[owner, type, properties, the label properties that hold a catalog text]`. It returns null for a control that only a test draws, and
 * undefined for one that neither the source nor a test explains.
 */
export function createControlNamer(product, tests = []) {
  const { names, isFixed } = nameControls(product);
  const components = new Set(product.map(({ owner }) => owner));
  const keyOf = (type, owner) => `${type} ${owner}`;
  const index = groupBy(product, ({ type, owner }) => keyOf(type, owner));
  const drawnByTests = new Set(tests.map(({ owner, type }) => keyOf(type, owner)));
  const sets = (element, props) =>
    element.isOpen
      ? element.keys.every((key) => props.includes(key))
      : element.keys.join() === props.join();
  /** Find the element at `at`. Another component may call the function that creates it. */
  const find = (owners, at) => {
    const [, type, props, texts] = owners[at];
    for (let around = at; around < owners.length; around += 1) {
      const found = (index.get(keyOf(type, owners[around][0])) ?? []).filter((item) =>
        sets(item, props),
      );
      // Elements with the same properties differ in which of them hold a record's words.
      const alike = found.filter((item) => textProperties(item).join() === texts.join());
      if (found.length) return { around, found: alike.length ? alike : found };
    }
    return null;
  };
  return (owners) => {
    for (let at = 0; at < owners.length; at += 1) {
      const match = find(owners, at);
      if (!match?.found.some(({ isControl, isOpen }) => isControl || isOpen)) continue;
      let { around, found } = match;
      for (;;) {
        const personal = found.filter((element) => names.has(element) && !isFixed(element));
        const named = personal.length ? personal : found.filter((element) => names.has(element));
        if (named.length) return names.get(named[0]);
        const outer = around + 1;
        // The test draws this component itself, so the label is its own.
        if (!owners.slice(outer).some(([owner]) => components.has(owner))) return null;
        const next = find(owners, outer);
        if (!next) return undefined;
        ({ around, found } = next);
      }
    }
    const isStandIn = owners.some(([owner, type]) => drawnByTests.has(keyOf(type, owner)));
    return isStandIn || !owners.some(([owner]) => components.has(owner)) ? null : undefined;
  };
}
