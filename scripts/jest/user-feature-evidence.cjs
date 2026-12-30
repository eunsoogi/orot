'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Jest setup file that records what one test file puts on the screen: the screens, the actions a
// person can take on them and the catalog texts. It is active only when OROT_USER_FEATURE_DIR is
// set. The host wrapper reports every committed host element, so an element that is created but
// never shown does not count. Only catalog texts, test identifiers and component names are written;
// a string that comes from a fixture or a person's record never leaves the test.
const REPO_ROOT = path.resolve(__dirname, '../..');
const ACTION_ROLES = new Set([
  'adjustable',
  'button',
  'checkbox',
  'imagebutton',
  'link',
  'menuitem',
  'radio',
  'switch',
  'tab',
  'togglebutton',
]);
const ACTION_HANDLER =
  /^on(?:Press|Click|Change|ChangeText|EndEditing|ValueChange|AccessibilityAction|Refresh|\w+(?:Press|Choice|Action|Select|Toggle|Pick))$/;
// A test may show a part of the app without the route or sheet around it.
const ANY_SCREEN = 'any screen';
const LETTER = /\p{L}/gu;
const PLACEHOLDER = /\{[A-Za-z]\w*\}/gu;

const isLetter = (character) => character !== undefined && /\p{L}/u.test(character);

/** Check that the value is the text with anything in place of its placeholders. */
function isWhole(value, parts) {
  const last = parts.at(-1);
  let end = parts[0].length;
  if (!value.startsWith(parts[0]) || !value.endsWith(last)) return false;
  for (const part of parts.slice(1, -1)) {
    const start = value.indexOf(part, end);
    if (start < 0) return false;
    end = start + part.length;
  }
  return end + last.length <= value.length;
}

/** Check that the value holds the parts in order, with no letter beside an edge that must be free. */
function holds(value, parts, freeStart, freeEnd) {
  for (
    let start = value.indexOf(parts[0]);
    start >= 0;
    start = value.indexOf(parts[0], start + 1)
  ) {
    let end = start + parts[0].length;
    for (const part of parts.slice(1)) {
      const next = value.indexOf(part, end);
      if (next < 0) return false;
      end = next + part.length;
    }
    if (!(freeStart && isLetter(value[start - 1])) && !(freeEnd && isLetter(value[end])))
      return true;
  }
  return false;
}

/**
 * Turn one catalog text into a check, or null when it has no letters of its own to recognise. Plain
 * searches keep the time linear; a pattern with several placeholders took minutes on long values.
 */
function textMatcher(template, whole) {
  const parts = template.split(PLACEHOLDER);
  const letters = parts.join('').match(LETTER)?.length ?? 0;
  if (letters === 0 || (letters === 1 && parts.length > 1)) return null;
  if (whole) return (value) => (parts.length > 1 ? isWhole(value, parts) : value === template);
  // A short word such as a unit must stand alone, or it would match inside other words.
  const [start, end] = [parts[0], parts.at(-1)].map((edge) => letters < 4 && edge !== '');
  return (value) => holds(value, parts.filter(Boolean), start, end);
}

/** Name an action by the catalog text a person reads or hears, so that moving code keeps the name. */
function createActionNamer(catalog) {
  const exact = new Map();
  const patterns = [];
  for (const template of [...new Set(Object.values(catalog))].sort()) {
    if (!template.includes('{')) exact.set(template, template);
    else {
      const matches = textMatcher(template, true);
      if (matches) patterns.push([template.replace(PLACEHOLDER, '').length, template, matches]);
    }
  }
  patterns.sort((a, b) => b[0] - a[0]);
  return (label, testID) => {
    const text = label && (exact.get(label) ?? patterns.find((entry) => entry[2](label))?.[1]);
    if (text) return text;
    // Row identifiers carry record keys after the feature name; keep only the feature name.
    const id =
      typeof testID === 'string' ? testID.replace(/[:/].*$|[-_.]?\w*\d[\w:.-]*$/u, '') : '';
    return id ? `#${id}` : null;
  };
}

const componentName = ({ type }) => {
  const inner = type?.type ?? type?.render ?? type;
  return typeof inner === 'function' ? (type.displayName ?? inner.displayName ?? inner.name) : null;
};

/**
 * Check whether the element is in a part that is hidden from people, such as a root tab that stays
 * mounted behind another one. Host elements always carry their latest properties; React parents may not.
 * With `isDrawn`, for text that is drawn, a part inside a labelled element is only silent: the label
 * speaks for it.
 */
function isHidden(instance, isDrawn) {
  let hidden = false;
  for (let node = instance; node?.props; node = node.parent)
    if (node.props.accessibilityElementsHidden === true) hidden = true;
    else if (isDrawn && node.props.accessibilityLabel) hidden = false;
  return hidden;
}

/** Find the sheet or route that contains a host element by walking up its React parents. */
function screenOf(fiber) {
  let body = false;
  for (let node = fiber; node; node = node.return) {
    const props = node.memoizedProps ?? node.pendingProps;
    let name = componentName(node);
    if (name === 'Modal') {
      // The component that asked for the sheet names it, not the shared modal frames.
      let owner = node;
      while (owner && ['Modal', 'NavigationModal'].includes(name)) {
        owner = owner._debugOwner;
        name = owner && componentName(owner);
      }
      if (name) return { screen: `sheet ${name}`, body: true };
    }
    if (name === 'NavigationRouteSceneBody') body = true;
    if (name === 'NavigationRouteScene') {
      const screen =
        props.route.name === 'root' ? `root ${props.rootTabs?.activeTab}` : props.route.name;
      return { screen, body };
    }
  }
  return null;
}

function visibleText(instance) {
  return instance.children
    .map((child) => (typeof child.text === 'string' ? child.text : visibleText(child)))
    .join('');
}

function collectStrings(value, add, depth = 0) {
  if (typeof value === 'string') add(value);
  else if (value && typeof value === 'object' && depth < 4 && !value.$$typeof)
    for (const [key, item] of Object.entries(value))
      if (!['children', 'style', 'testID'].includes(key)) collectStrings(item, add, depth + 1);
}

function createRecorder() {
  const strings = new Set();
  const read = new Set();
  const screens = new Set();
  const actions = new Map();
  const catalogs = [];
  const addAction = (screen, kind, label, testID) => {
    const entry = [screen ?? ANY_SCREEN, kind, label ?? '', testID ?? ''];
    actions.set(entry.join('\0'), entry);
  };

  return {
    /** Wrap the catalog so that each text a test looks up is known by its key. */
    catalog(entries) {
      catalogs.push(entries);
      return new Proxy(entries, {
        get(target, key, receiver) {
          if (typeof key === 'string' && Object.hasOwn(target, key)) read.add(key);
          return Reflect.get(target, key, receiver);
        },
      });
    },
    /** Record one committed text with the host element that holds it. */
    text(value, parent) {
      if (!isHidden(parent, true)) strings.add(value);
    },
    /** Record one committed host element. */
    host(instance) {
      const { type, props } = instance;
      if (isHidden(instance)) return;
      collectStrings(props, (value) => strings.add(value));
      const handlers = Object.keys(props).filter(
        (key) => ACTION_HANDLER.test(key) && typeof props[key] === 'function',
      );
      const role = props.accessibilityRole ?? props.role;
      const items = Array.isArray(props.actions) && props.onAction ? props.actions : null;
      const isText = instance.children.some((child) => typeof child.text === 'string');
      if (!handlers.length && !isText) return;
      const found = screenOf(instance.unstable_fiber);
      const screen = found?.screen;
      // The navigation bar surrounds every route, so only its body proves that a screen has content.
      if (found?.body) screens.add(screen);
      if (items) {
        for (const item of items)
          addAction(screen, 'button', item.accessibilityLabel ?? item.label, item.testID);
      } else if (handlers.length) {
        const kind = ACTION_ROLES.has(role) ? role : type === 'TextInput' ? 'field' : 'control';
        const label = props.accessibilityLabel ?? props.placeholder ?? visibleText(instance);
        addAction(screen, kind, label, props.testID);
      }
    },
    /** Reduce the observations to list entries; raw strings are dropped here. */
    result() {
      const catalog = Object.assign({}, ...catalogs);
      const nameAction = createActionNamer(catalog);
      const values = [...strings];
      const texts = [...read].filter((key) => {
        const matches = textMatcher(catalog[key], false);
        return matches && values.some(matches);
      });
      const named = [...actions.values()].flatMap(([screen, kind, label, testID]) => {
        const name = nameAction(label, testID);
        return name ? [`${screen} › ${kind} › ${name.replace(/[\s`]+/gu, ' ')}`] : [];
      });
      return {
        screens: [...screens].sort(),
        actions: [...new Set(named)].sort(),
        texts: texts.sort(),
        read: [...read].filter((key) => !texts.includes(key)).sort(),
      };
    },
  };
}

if (globalThis.afterAll && process.env.OROT_USER_FEATURE_DIR) {
  const recorder = createRecorder();
  globalThis.__OROT_USER_FEATURES__ = recorder;
  const testFile = path.relative(REPO_ROOT, globalThis.expect.getState().testPath);
  globalThis.afterAll(() => {
    const directory = path.resolve(REPO_ROOT, process.env.OROT_USER_FEATURE_DIR);
    fs.mkdirSync(directory, { recursive: true });
    const record = { testFile, ...recorder.result() };
    // One file per worker keeps parallel workers from interleaving lines.
    fs.appendFileSync(
      path.join(directory, `features-${process.pid}.ndjson`),
      `${JSON.stringify(record)}\n`,
    );
  });
}

module.exports = { createActionNamer, createRecorder, textMatcher };
