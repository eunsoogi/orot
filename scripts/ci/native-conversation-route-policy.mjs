import { readdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  args,
  closing,
  elements,
  evaluate,
  has,
  keywords,
  pairs,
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
/** Helpers whose parameter becomes a root tab identifier, discovered from their bodies. */
export function tabSinks(sources) {
  const sinks = [...seedSinks];
  for (let changed = true; changed;) {
    changed = false;
    for (const tokens of sources.map(tokenize))
      for (let i = 0; i < tokens.length; i += 1) {
        if (tokens[i].value !== 'func' || tokens[i + 2]?.value !== '(') continue;
        const close = closing(tokens, i + 2);
        const body = tokens.findIndex((t, k) => k > close && t.value === '{');
        if (body < 0) continue;
        const params = split(tokens, i + 3, close).map(([a]) => ({
          label: tokens[a].value === '_' ? null : tokens[a].value,
          name: tokens[a + 1]?.value === ':' ? tokens[a].value : tokens[a + 1]?.value,
        }));
        const lookup = (word) =>
          params.some((p) => p.name === word) ? { strings: [`\u0001${word}`] } : null;
        const end = closing(tokens, body);
        params.forEach((param, position) => {
          const marker = `\u0001${param.name}`;
          const known = (s) => s.name === tokens[i + 1].value && s.position === position;
          if (sinks.some(known)) return;
          const reaches =
            scanCalls(tokens, body, end, lookup, sinks, (value) => has(value, marker)) ||
            tokens
              .slice(body, end)
              .some(
                (t, k) =>
                  t.type === 'string' &&
                  has(evaluate(tokens, body + k, body + k + 1, lookup), `navigation-tab-${marker}`),
              );
          if (reaches)
            (sinks.push({ name: tokens[i + 1].value, label: param.label, position }),
              (changed = true));
        });
      }
  }
  return sinks;
}
function scanCalls(tokens, from, to, lookup, sinks, matches, report = () => {}) {
  let found = false;
  for (let i = from; i < to; i += 1) {
    if (
      tokens[i].type !== 'word' ||
      tokens[i + 1]?.value !== '(' ||
      tokens[i - 1]?.value === 'func'
    )
      continue;
    const call = args(tokens, i + 1);
    for (const sink of sinks.filter((s) => s.name === tokens[i].value))
      call.forEach((arg) => {
        // Unlabeled arguments are checked in any position, so reordering cannot hide the tab.
        const target = sink.label ? arg.label === sink.label : !arg.label;
        if (target && matches(evaluate(tokens, arg.from, arg.to, lookup)))
          ((found = true), report(i, `passes "${RETIRED_TAB}" to ${sink.name}`));
      });
  }
  return found;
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
            !/^[(),:\[\]<>?-]$|^[A-Za-z_]\w*$/.test(t.value)),
      );
      if (tokens[head]?.value === 'in' && head > i + 1) {
        const receiver =
          tokens[i - 1]?.type === 'word' && tokens[i - 2]?.value === '.' ? i - 3 : -1;
        const start =
          tokens[receiver]?.value === ']'
            ? tokens.findLastIndex((t, k) => k < receiver && closing(tokens, k) === receiver)
            : receiver;
        const items = receiver >= 0 ? elements(tokens, start, receiver + 1, lookup) : null;
        pending.push(scope);
        bindPattern(
          tokens
            .slice(i + 1, head)
            .filter(
              (t, k, all) =>
                t.type === 'word' &&
                !all.slice(0, k).some((p) => p.value === '>' || p.value === ':') &&
                !(all[k - 1]?.value === ':'),
            )
            .map((t) => t.value),
          items,
        );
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
        split(tokens, i + 3, close).map(([a]) => [
          tokens[a + 1]?.value === ':' ? tokens[a].value : tokens[a + 1]?.value,
          { strings: null },
        ]),
      );
      pending.push(params);
    } else if (['let', 'var'].includes(token.value) && tokens[i + 1]?.type === 'word') {
      const equals = tokens.findIndex(
        (t, k) => k > i && (t.value === '=' || t.nl || t.value === '{'),
      );
      if (tokens[equals]?.value !== '=') continue;
      let end = equals + 1;
      while (
        end < tokens.length &&
        !(
          end > equals + 1 &&
          (tokens[end].nl || tokens[end].value === ';' || tokens[end].value === '}')
        )
      )
        end = pairs[tokens[end].value] ? closing(tokens, end) + 1 : end + 1;
      scopes.at(-1).set(tokens[i + 1].value, {
        strings: evaluate(tokens, equals + 1, end, lookup),
        elements: elements(tokens, equals + 1, end, lookup),
      });
    }
    if (token.type === 'string' || (token.type === 'word' && lookup(token.value)?.strings))
      if (tokens[i - 1]?.value !== '+' && !allowed.some(([a, b]) => a <= i && i < b)) {
        let end = i + 1;
        while (tokens[end]?.value === '+' && tokens[end + 1]) end += 2;
        if (has(evaluate(tokens, i, end, lookup), RETIRED_ID))
          report(i, `builds ${RETIRED_ID} outside an allowed absence assertion`);
      }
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
    scanCalls(tokens, i, i + 1, lookup, sinks, (value) => has(value, RETIRED_TAB), report);
  }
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
