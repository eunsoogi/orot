import { readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// All native journeys enter Conversation through Overview. Only the shared
// negative assertion may name the removed accessibility identifier.
const allowedAbsence =
  'XCTAssertFalse(UITestConditions.element(app, "navigation-tab-conversation").exists, app.debugDescription)';
const legacySelector = '"navigation-tab-conversation"';

// Read only the tokens relevant to navigation calls. Swift block comments can
// nest; skip them before interpreting commas, arguments, or retired selectors.
function swiftTokens(source) {
  const token = /\s+|\/\/[^\n]*|\/\*|"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|[A-Za-z_]\w*|./gy;
  const tokens = [];
  while (token.lastIndex < source.length) {
    const value = token.exec(source)[0];
    if (value === '/*') {
      let depth = 1;
      const boundary = /\/\*|\*\//g;
      boundary.lastIndex = token.lastIndex;
      let match;
      while (depth && (match = boundary.exec(source))) {
        depth += match[0] === '/*' ? 1 : -1;
      }
      token.lastIndex = depth ? source.length : boundary.lastIndex;
    } else if (!value.startsWith('//') && !/^\s/.test(value)) {
      tokens.push(value);
    }
  }
  return tokens;
}

export function usesRetiredConversationTab(source, entry) {
  if (entry === 'NavigationUITestConditions.swift') {
    source = source.replace(allowedAbsence, '');
  }
  const tokens = swiftTokens(source);
  if (tokens.includes(legacySelector)) return true;
  const opens = { '(': ')', '[': ']', '{': '}' };
  for (let index = 0; index + 1 < tokens.length; index++) {
    if (!['openTab', 'openOverflowTab'].includes(tokens[index]) || tokens[index + 1] !== '(') {
      continue;
    }
    const closing = [];
    for (let cursor = index + 2; cursor < tokens.length; cursor++) {
      const value = tokens[cursor];
      if (Object.hasOwn(opens, value)) closing.push(opens[value]);
      else if ([')', ']', '}'].includes(value)) {
        if (closing.pop() !== value) break;
      } else if (!closing.length && value === ',') {
        const second =
          tokens[cursor + 1] === 'tab' && tokens[cursor + 2] === ':' ? cursor + 3 : cursor + 1;
        if (tokens[second] === '"conversation"' && [',', ')'].includes(tokens[second + 1])) {
          return true;
        }
        break;
      }
    }
  }
  return false;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tests = new URL('../../apps/mobile/ios/OrotUITests/', import.meta.url);
  const failures = [];
  for (const entry of readdirSync(tests, { recursive: true }).filter((path) =>
    path.endsWith('.swift'),
  )) {
    if (usesRetiredConversationTab(readFileSync(new URL(entry, tests), 'utf8'), entry)) {
      failures.push(entry);
    }
  }
  if (failures.length) {
    console.error('Open Conversation through Overview, not the retired root tab:');
    console.error(failures.join('\n'));
    process.exitCode = 1;
  }
}
