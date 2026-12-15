import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { isJestTestOnlyPath } from './runtime-test-paths.mjs';

// Include feature hooks and non-component helpers. Core TypeScript is already
// installed for policy tests; parsing only candidate files keeps the scan small.
const appSource = /^apps\/mobile\/(?:src\/.+|[^/]+)\.[cm]?[jt]sx?$/;
const nativeSource =
  /^apps\/mobile\/ios\/(?!(?:OrotIntegrationTests|OrotTestSupport|OrotUITests)\/).+\.(?:swift|mm?|h)$/;
const hooks = new Map([
  ['subscribeToAppStateChanges', 'phase'],
  ['useAppForeground', 'phase'],
  ['useAppState', 'phase'],
  ['useAppForegroundTransitions', 'phase'],
  ['subscribeToLoss', 'lock'],
  ['subscribeRetainedAccessLifecycle', 'retained'],
  ['pendingPresentationRead', 'pending'],
  ['observeDailyMemoryActionProtection', 'lock'],
  ['observeAppearanceLoadProtection', 'lock'],
  ['subscribePhase', 'scene'],
  ['subscribeScene', 'scene'],
]);
const bridge = /^(?:appStateDidChange|ConversationExecutionChanged)$/;
const execution =
  /conversationExecutionNative|ConversationExecutionAdapter|ConversationExecutionEvent|protectedData|ExecutionChanged|subscribeToLoss|['"](?:phase|foreground)['"]/;
const candidate = new RegExp(
  [...hooks.keys(), 'AppState', 'appStateDidChange', execution.source].join('|'),
);

const property = (node) => node.name?.text ?? node.argumentExpression?.text ?? node.text;

// A local variable can carry the adapter, its factory or its subscriber.
// Only the subscription is an observer. Asking the adapter for access is not.
function executionBindings() {
  const factories = new Set(['conversationExecutionNative']);
  const adapters = new Set();
  const subscribers = new Set();
  const isAdapter = (value) => {
    const node = ts.skipOuterExpressions(value);
    if (ts.isConditionalExpression(node))
      return isAdapter(node.whenTrue) || isAdapter(node.whenFalse);
    if (
      ts.isBinaryExpression(node) &&
      [
        ts.SyntaxKind.QuestionQuestionToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.AmpersandAmpersandToken,
      ].includes(node.operatorToken.kind)
    )
      return isAdapter(node.left) || isAdapter(node.right);
    if (!ts.isCallExpression(node)) return ts.isIdentifier(node) && adapters.has(node.text);
    const method = property(ts.skipOuterExpressions(node.expression));
    if (factories.has(method)) return true;
    if (method !== 'useMemo' || !node.arguments.length) return false;
    const make = ts.skipOuterExpressions(node.arguments[0]);
    return factories.has(property(make)) || (ts.isArrowFunction(make) && isAdapter(make.body));
  };
  const isSubscriber = (value) => {
    const node = ts.skipOuterExpressions(value);
    if (ts.isIdentifier(node)) return subscribers.has(node.text);
    return property(node) === 'subscribe' && !!node.expression && isAdapter(node.expression);
  };
  const bind = (name, value) => {
    const source = ts.skipOuterExpressions(value);
    if (ts.isObjectBindingPattern(name)) {
      for (const part of name.elements) {
        const key = (part.propertyName ?? part.name).text;
        if (factories.has(key)) factories.add(part.name.text);
        if (key === 'subscribe' && isAdapter(source)) subscribers.add(part.name.text);
      }
    } else if (ts.isIdentifier(name)) {
      if (factories.has(property(source))) factories.add(name.text);
      if (isAdapter(source)) adapters.add(name.text);
      if (isSubscriber(source)) subscribers.add(name.text);
    }
  };
  return { bind, isSubscriber };
}

function mobileSignals(path, source) {
  if (!candidate.test(source)) return [];
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const tags = [];
  const names = new Map(hooks);
  names.set('AppState', 'AppState');
  const bindings = executionBindings();
  const visit = (node) => {
    if (ts.isImportSpecifier(node)) {
      const original = node.propertyName?.text;
      if (node.propertyName) bindings.bind(node.name, node.propertyName);
      if (original === 'AppState') names.set(node.name.text, 'AppState');
      if (hooks.has(original)) names.set(node.name.text, hooks.get(original));
      return;
    }
    if (ts.isBindingElement(node) && node.propertyName && names.has(node.propertyName.text)) {
      names.set(node.name.text, names.get(node.propertyName.text));
    }
    if (ts.isTypeNode(node)) return;
    if (ts.isVariableDeclaration(node) && node.initializer) {
      bindings.bind(node.name, node.initializer);
      const original = property(node.initializer);
      if (ts.isIdentifier(node.name) && names.has(original))
        names.set(node.name.text, names.get(original));
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      bindings.bind(node.left, node.right);
    }
    if (ts.isCallExpression(node)) {
      const method = property(node.expression);
      // A store can receive the subscriber itself instead of a call expression.
      // A bound method can also be installed long after its owner was created.
      const references = [node.expression, ...node.arguments];
      if (['bind', 'call', 'apply'].includes(method) && node.expression.expression)
        references.push(node.expression.expression);
      for (const ref of references) {
        if (bindings.isSubscriber(ref)) {
          tags.push('execution');
          continue;
        }
        if (
          !ts.isIdentifier(ref) &&
          !ts.isPropertyAccessExpression(ref) &&
          !ts.isElementAccessExpression(ref)
        )
          continue;
        const kind = names.get(property(ref));
        if (kind && kind !== 'AppState') tags.push(kind);
      }
      if (
        method === 'subscribe' &&
        !bindings.isSubscriber(node.expression) &&
        node.arguments.length === 1 &&
        execution.test(source)
      ) {
        const target = node.expression.expression?.getText(tree) ?? '';
        if (
          /native|execution|protection|adapter|^port$|^bridge$/i.test(target) ||
          /['"](?:phase|protectedData|foreground)['"]/.test(node.getText(tree))
        )
          tags.push('execution');
      }
    }
    // Catch aliasing, computed access and destructuring, including RN.AppState.
    // A synchronous currentState read only gates actions; it cannot subscribe.
    if (
      (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) &&
      (node.text === 'AppState' || names.get(node.text) === 'AppState') &&
      property(node.parent) !== 'currentState' &&
      !(ts.isCallExpression(node.parent) && property(node.parent.expression) === 'spyOn')
    ) {
      const receiver =
        ts.isPropertyAccessExpression(node.parent) || ts.isElementAccessExpression(node.parent)
          ? node.parent
          : node;
      if (property(receiver.parent) !== 'currentState') tags.push('app');
    }
    if (ts.isStringLiteralLike(node) && bridge.test(node.text)) tags.push('bridge');
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return tags;
}

function nativeSignals(source) {
  const tags = [];
  const names =
    /\b(?:(?:UI)?(?:Application|application|Scene|scene|Window|window))?(?:WillResignActive|DidEnterBackground|WillEnterForeground|DidBecomeActive|DidDisconnect|WillDeactivate|DidActivate|DidResignKey|DidBecomeKey|ProtectedDataWillBecomeUnavailable|ProtectedDataDidBecomeAvailable)(?:Notification)?\b|\bscenePhase\b|\bConversationExecutionChanged\b/gi;
  // Explanatory comments and sample snippets do not add subscriptions.
  for (const [name] of source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '').matchAll(names)) {
    if (/^didActivate$/i.test(name)) continue; // CallKit audio activation, not a scene notification.
    if (/protectedData/i.test(name)) tags.push('lock');
    else if (/ExecutionChanged/i.test(name)) tags.push('bridge');
    else tags.push('scene');
  }
  return tags;
}

export function observerSignature(path, source) {
  const tags = nativeSource.test(path)
    ? nativeSignals(source)
    : appSource.test(path) &&
        !isJestTestOnlyPath(path) &&
        !/\/(?:__fixtures__|__mocks__|testSupport|testing)\//.test(path)
      ? mobileSignals(path, source)
      : [];
  // Count repeated listeners. An audited file does not grant permission to
  // add a second handler, including one for a different transition.
  return tags.sort().join(' ');
}

export function observerInventory() {
  const result = {};
  const files = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', 'apps/mobile'],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  for (const path of files.split('\0')) {
    if ((!appSource.test(path) && !nativeSource.test(path)) || !existsSync(path)) continue;
    const signature = observerSignature(path, readFileSync(path, 'utf8'));
    if (signature) result[path.slice('apps/mobile/'.length)] = signature;
  }
  return result;
}
