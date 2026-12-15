import { readdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  args,
  closing,
  declarationValue,
  elements,
  evaluate,
  has,
  joinedStrings,
  keywords,
  split,
  tokenize,
} from './swift-source-tokens.mjs';

// All native journeys enter Conversation through Overview (#2752, #3856). Only the shared
// absence assertions may name the removed accessibility identifier. The policy follows Swift
// tokens, string literals, interpolation, `+` joins, local bindings, loops and helpers whose
// parameter becomes `navigation-tab-<tab>`, so layout, comments and indirection cannot hide an entry.
const RETIRED_ID = 'navigation-tab-conversation';
const RETIRED_TAB = 'conversation';
export const allowedAbsences = {
  'NavigationUITestConditions.swift':
    'XCTAssertFalse(UITestConditions.element(app,"navigation-tab-conversation").exists,app.debugDescription)',
  'NavigationLayoutIntegrationTests.swift':
    'XCTAssertNil(visibleView("navigation-tab-conversation"))',
};
const seedSinks = [
  { name: 'openTab', label: null, position: 1 },
  { name: 'openOverflowTab', label: 'tab', position: 1 },
];
/** Discover helpers by following their parameters through the same scopes and joins as real values. */
export function tabSinks(sources) {
  const sinks = [...seedSinks];
  const files = sources.map(tokenize);
  // A helper can forward its parameter to a helper declared later or in a different file.
  for (let previous = 0; previous < sinks.length;) {
    previous = sinks.length;
    for (const tokens of files) {
      const parameters = new Map();
      const parameter = (name, label, position) => {
        const marker = `\u0001${parameters.size}\u0001`;
        parameters.set(marker, { name, label, position });
        return [marker];
      };
      const record = (values, prefix = '') => {
        for (const value of values ?? []) {
          if (!value.startsWith(prefix)) continue;
          const param = parameters.get(value.slice(prefix.length));
          if (param && !sinks.some((s) => s.name === param.name && s.position === param.position))
            sinks.push(param);
        }
      };
      walkBindings(
        tokens,
        (i, lookup) => {
          record(joinedStrings(tokens, i, lookup), 'navigation-tab-');
          tabArguments(tokens, i, lookup, sinks, (values) => record(values), true);
        },
        parameter,
      );
    }
  }
  return sinks;
}

function tabArguments(tokens, i, lookup, sinks, visit, forwarding = false) {
  if (tokens[i + 1]?.value !== '(' || tokens[i - 1]?.value === 'func') return;
  for (const sink of sinks) {
    if (tokens[i].value !== sink.name) continue;
    const call = args(tokens, i + 1);
    // openTab takes the app and then the tab. Only propagate the latter as a helper parameter.
    // For literal calls keep catching reordered entries as well.
    const unlabeled = call.filter((arg) => !arg.label);
    for (const [index, arg] of call.entries()) {
      if (arg.label !== sink.label) continue;
      if (sink.name === 'openTab') {
        if (forwarding && arg !== unlabeled[1]) continue;
      } else if (!sink.label && index !== sink.position) continue;
      visit(evaluate(tokens, arg.from, arg.to, lookup), sink.name);
    }
  }
}

function walkBindings(tokens, visit, parameter) {
  const scopes = [new Map()];
  const pending = [];
  const lookup = (word) => scopes.findLast((scope) => scope.has(word))?.get(word) ?? null;
  const bindPattern = (names, items) =>
    names.forEach(
      (name, k) =>
        name !== '_' &&
        pending.at(-1).set(name, {
          strings:
            items?.flatMap((tuple) => tuple[names.length === 1 ? 0 : k] ?? []).filter(Boolean) ??
            null,
        }),
    );
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.value === '{' && token.type === 'punct') {
      const scope = pending.pop() ?? new Map();
      const head = tokens.findIndex(
        (t, k) =>
          k > i &&
          (t.value === 'in' ||
            keywords.has(t.value) ||
            !/^[(),:[\]<>?-]$|^[A-Za-z_]\w*$/.test(t.value)),
      );
      const explicit = tokens[head]?.value === 'in' && head > i + 1;
      if (explicit || ['forEach', 'map'].includes(tokens[i - 1]?.value)) {
        const receiver =
          tokens[i - 1]?.type === 'word' && tokens[i - 2]?.value === '.' ? i - 3 : -1;
        const start =
          tokens[receiver]?.value === ']'
            ? tokens.findLastIndex(
                (t, k) => k < receiver && t.value === '[' && closing(tokens, k) === receiver,
              )
            : receiver;
        const items = receiver >= 0 ? elements(tokens, start, receiver + 1, lookup) : null;
        pending.push(scope);
        const names = explicit
          ? tokens
              .slice(i + 1, head)
              .filter(
                (t, k, all) =>
                  t.type === 'word' &&
                  !all.slice(0, k).some((p) => p.value === '>' || p.value === ':') &&
                  !(all[k - 1]?.value === ':'),
              )
              .map((t) => t.value)
          : ['$0'];
        bindPattern(names, items);
        pending.pop();
      }
      scopes.push(scope);
    } else if (token.value === '}' && token.type === 'punct') scopes.length > 1 && scopes.pop();
    else if (token.value === 'for' && token.type === 'word') {
      const at = tokens.findIndex((t, k) => k > i && t.value === 'in');
      const open = tokens.findIndex((t, k) => k > at && t.value === '{');
      const stop = tokens.findIndex((t, k) => k > at && (t.value === 'where' || k === open));
      pending.push(new Map());
      bindPattern(
        tokens
          .slice(i + 1, at)
          .filter((t) => t.type === 'word' && !['case', 'let', 'var'].includes(t.value))
          .map((t) => t.value),
        elements(tokens, at + 1, stop, lookup),
      );
    } else if (token.value === 'func' && tokens[i + 2]?.value === '(') {
      const close = closing(tokens, i + 2);
      const params = new Map(
        split(tokens, i + 3, close).map(([a], position) => {
          const first = tokens[a].value;
          const name = tokens[a + 1]?.value === ':' ? first : tokens[a + 1]?.value;
          const label = first === '_' ? null : first;
          return [name, { strings: parameter?.(tokens[i + 1].value, label, position) ?? null }];
        }),
      );
      pending.push(params);
    } else if (['let', 'var'].includes(token.value) && tokens[i + 1]?.type === 'word') {
      const value = declarationValue(tokens, i, lookup);
      if (value) scopes.at(-1).set(tokens[i + 1].value, value);
    }
    visit(i, lookup);
  }
}

/** Findings as `line: reason` for one Swift file. */
export function retiredConversationTabFindings(source, entry = '', sinks = tabSinks([source])) {
  const tokens = tokenize(source);
  const findings = [];
  const report = (i, reason) => findings.push(`${tokens[i]?.line ?? 0}: ${reason}`);
  const allowed = [];
  const absence = allowedAbsences[basename(entry)];
  if (absence) {
    const wanted = tokenize(absence);
    const same = (a, b) =>
      a.type === b.type &&
      (a.type === 'string' ? a.parts.join() === b.parts.join() : a.value === b.value);
    for (let i = 0; i + wanted.length <= tokens.length; i += 1)
      if (wanted.every((t, k) => same(t, tokens[i + k]))) allowed.push([i, i + wanted.length]);
  }
  walkBindings(tokens, (i, lookup) => {
    const token = tokens[i];
    if (
      !allowed.some(([a, b]) => a <= i && i < b) &&
      has(joinedStrings(tokens, i, lookup), RETIRED_ID)
    )
      report(i, `builds ${RETIRED_ID} outside an allowed absence assertion`);
    if (
      token.type === 'string' &&
      /대화\s*탭/.test(token.parts.filter((p) => typeof p === 'string').join(''))
    )
      report(i, 'expects the retired conversation tab label');
    if (
      token.type === 'string' &&
      has(evaluate(tokens, i, i + 1, lookup), RETIRED_TAB) &&
      tokens[i + 1]?.value === ',' &&
      tokens[i - 1]?.value === '(' &&
      tokens[i + 2]?.value === '['
    )
      report(i, 'lists conversation as a root tab case');
    tabArguments(tokens, i, lookup, sinks, (values, name) => {
      if (has(values, RETIRED_TAB)) report(i, `passes "${RETIRED_TAB}" to ${name}`);
    });
  });
  if (absence && !allowed.length) report(0, `misses the shared absence assertion ${absence}`);
  return findings;
}

export function usesRetiredConversationTab(source, entry) {
  return retiredConversationTabFindings(source, entry).length > 0;
}

export function scanNativeSources(root = new URL('../../apps/mobile/ios/', import.meta.url)) {
  const files = ['OrotUITests', 'OrotIntegrationTests', 'OrotMobile'].flatMap((dir) =>
    readdirSync(new URL(`${dir}/`, root), { recursive: true })
      .filter((path) => path.endsWith('.swift'))
      .map((path) => [`${dir}/${path}`, readFileSync(new URL(`${dir}/${path}`, root), 'utf8')]),
  );
  const sinks = tabSinks(files.map(([, source]) => source));
  return files.flatMap(([path, source]) =>
    retiredConversationTabFindings(source, path, sinks).map((f) => `${path}:${f}`),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const failures = scanNativeSources();
  if (failures.length) {
    console.error('Open Conversation through Overview, not the retired root tab:');
    console.error(failures.join('\n'));
    process.exitCode = 1;
  }
}
