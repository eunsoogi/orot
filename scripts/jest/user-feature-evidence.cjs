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
  /^on(?:Press|Click|ChangeText|EndEditing|ValueChange|AccessibilityAction|Refresh|\w+(?:Press|Choice|Action|Select|Toggle|Pick))$/;
const LETTER = /\p{L}/gu;
const PLACEHOLDER = /\{[A-Za-z]\w*\}/gu;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** Turn one catalog text into a pattern, or null when it has no letters of its own to recognise. */
function textPattern(template, whole) {
  const literal = template.replace(PLACEHOLDER, '');
  const letters = literal.match(LETTER)?.length ?? 0;
  if (letters === 0 || (letters === 1 && literal !== template)) return null;
  const body = template.split(PLACEHOLDER).map(escape).join('[^\\0]*?');
  if (whole) return new RegExp(`^${body}$`, 'u');
  // A short word such as a unit must stand alone, or it would match inside other words.
  return new RegExp(letters < 4 ? `(?<!\\p{L})${body}(?!\\p{L})` : body, 'u');
}

/** Name an action by the catalog text a person reads or hears, so that moving code keeps the name. */
function createActionNamer(catalog) {
  const exact = new Map();
  const patterns = [];
  for (const template of [...new Set(Object.values(catalog))].sort()) {
    if (!template.includes('{')) exact.set(template, template);
    else {
      const pattern = textPattern(template, true);
      if (pattern) patterns.push([template.replace(PLACEHOLDER, '').length, template, pattern]);
    }
  }
  patterns.sort((a, b) => b[0] - a[0]);
  return (label, testID) => {
    const text = label && (exact.get(label) ?? patterns.find((entry) => entry[2].test(label))?.[1]);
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
 * Find the sheet or route that contains a host element by walking up its React parents. A root tab
 * that stays mounted behind another one is hidden from people, so nothing in it is on the screen.
 */
function screenOf(fiber) {
  let body = false;
  for (let node = fiber; node; node = node.return) {
    const props = node.memoizedProps ?? node.pendingProps;
    if (props?.accessibilityElementsHidden === true) return null;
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

  const chains = new Map(); // MEASUREMENT ONLY
  let fiber = null;
  const addAction = (screen, kind, label, testID) => {
    const entry = [screen ?? '', kind, label ?? '', testID ?? ''];
    actions.set(entry.join('\0'), entry);
    const names = [];
    for (let node = fiber; node; node = node.return) {
      const name = componentName(node);
      if (name && names.at(-1) !== name) names.push(name);
    }
    chains.set([...entry, names].join('\0'), [entry, names]);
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
    text(value) {
      strings.add(value);
    },
    /** Record one committed host element. */
    host(instance) {
      const { type, props } = instance;
      collectStrings(props, (value) => strings.add(value));
      const handlers = Object.keys(props).filter(
        (key) => ACTION_HANDLER.test(key) && typeof props[key] === 'function',
      );
      const role = props.accessibilityRole ?? props.role;
      const items = Array.isArray(props.actions) && props.onAction ? props.actions : null;
      const isText = instance.children.some((child) => typeof child.text === 'string');
      if (!handlers.length && !isText) return;
      fiber = instance.unstable_fiber;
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
      const shownText = [...strings].join('\0');
      const texts = [...read].filter((key) => textPattern(catalog[key], false)?.test(shownText));
      const named = [...actions.values()].flatMap(([screen, kind, label, testID]) => {
        const name = nameAction(label, testID);
        return screen && name ? [`${screen} | ${kind} | ${name}`] : [];
      });
      return {
        chains: [...chains.values()].map(([[screen, kind, label, testID], names]) => [
          screen,
          kind,
          nameAction(label, testID),
          names.join('<'),
        ]),
        screens: [...screens].sort(),
        actions: [...new Set(named)].sort(),
        texts: texts.sort(),
        read: [...read].filter((key) => !texts.includes(key)).sort(),
      };
    },
  };
}

if (typeof afterAll === 'function' && process.env.OROT_USER_FEATURE_DIR) {
  const recorder = createRecorder();
  globalThis.__OROT_USER_FEATURES__ = recorder;
  const testFile = path.relative(REPO_ROOT, expect.getState().testPath);
  afterAll(() => {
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

module.exports = { createActionNamer, createRecorder, textPattern };
