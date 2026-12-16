import ts from 'typescript';

export const property = (node) => node.name?.text ?? node.argumentExpression?.text ?? node.text;

// A local variable can carry the adapter, its factory or its subscriber.
// Only the subscription is an observer. Asking the adapter for access is not.
export function executionBindings(tree) {
  // Resolve a local by declaration so two components can both name a ref "events".
  const scopes = new Map();
  const declare = (name) => {
    if (!ts.isIdentifier(name)) {
      for (const part of name.elements) if (ts.isBindingElement(part)) declare(part.name);
      return;
    }
    const owner = ts.findAncestor(
      ts.isFunctionDeclaration(name.parent) ? name.parent.parent : name,
      (p) => ts.isBlock(p) || ts.isFunctionLike(p) || ts.isSourceFile(p),
    );
    if (!scopes.has(owner)) scopes.set(owner, new Map());
    scopes.get(owner).set(name.text, name);
  };
  const binding = (node) => {
    const owner = ts.findAncestor(node, (p) => scopes.get(p)?.has(node.text));
    return scopes.get(owner)?.get(node.text) ?? node.text;
  };
  const factories = new Set(['conversationExecutionNative']);
  const adapters = new Set();
  const subscribers = new Set();
  const refHooks = new Set(['useRef']);
  const stateHooks = new Set(['useState']);
  const pairs = new Set();
  const keyOf = (value) => {
    const node = ts.skipOuterExpressions(value);
    return ts.isIdentifier(node) ? binding(node) : property(node);
  };
  // useState calls a function initializer. A nested callback or a phase read
  // inside the initializer says nothing about the value it returns.
  const returnsAdapter = (node) => {
    if (ts.isFunctionLike(node)) return false;
    if (ts.isReturnStatement(node)) return !!node.expression && isAdapter(node.expression);
    return ts.forEachChild(node, returnsAdapter) === true;
  };
  const isFactory = (value) => {
    const node = ts.skipOuterExpressions(value);
    if (ts.isIdentifier(node)) return factories.has(binding(node));
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
      return factories.has(property(node));
    if (!ts.isFunctionLike(node) || !node.body) return false;
    return ts.isBlock(node.body) ? returnsAdapter(node.body) : isAdapter(node.body);
  };
  const isAdapterPair = (value) => {
    const node = ts.skipOuterExpressions(value);
    if (ts.isIdentifier(node)) return pairs.has(binding(node));
    if (!ts.isCallExpression(node) || !stateHooks.has(keyOf(node.expression))) return false;
    const initial = node.arguments[0];
    return !!initial && (isFactory(initial) || isAdapter(initial));
  };
  const refs = new Map();
  const currentOwner = (node) =>
    (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
    property(node) === 'current' &&
    ts.skipOuterExpressions(node.expression);
  // Follow the value held by the ref, not the name of an arbitrary .current store.
  const refFor = (value) => {
    const node = ts.skipOuterExpressions(value);
    if (ts.isIdentifier(node)) return refs.get(binding(node));
    if (ts.isCallExpression(node) && refHooks.has(keyOf(node.expression))) {
      return { adapter: !!node.arguments.length && isAdapter(node.arguments[0]) };
    }
  };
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
    const owner = currentOwner(node);
    if (owner) return !!refFor(owner)?.adapter;
    if (ts.isElementAccessExpression(node) && property(node) === '0')
      return isAdapterPair(node.expression);
    if (!ts.isCallExpression(node)) return ts.isIdentifier(node) && adapters.has(binding(node));
    if (isFactory(node.expression)) return true;
    return (
      keyOf(node.expression) === 'useMemo' && !!node.arguments[0] && isFactory(node.arguments[0])
    );
  };
  const isSubscriber = (value) => {
    const node = ts.skipOuterExpressions(value);
    if (ts.isIdentifier(node)) return subscribers.has(binding(node));
    return property(node) === 'subscribe' && !!node.expression && isAdapter(node.expression);
  };
  const bindSubscriber = (pattern) => {
    for (const part of pattern.elements)
      if ((part.propertyName ?? part.name).text === 'subscribe')
        subscribers.add(binding(part.name));
  };
  const bind = (name, value) => {
    const source = ts.skipOuterExpressions(value);
    if (ts.isArrayBindingPattern(name)) {
      // The setter at index one is never an execution adapter.
      const first = name.elements[0];
      if (first && ts.isBindingElement(first) && !first.dotDotDotToken && isAdapterPair(source)) {
        if (ts.isIdentifier(first.name)) adapters.add(binding(first.name));
        else if (ts.isObjectBindingPattern(first.name)) bindSubscriber(first.name);
      }
    } else if (ts.isObjectBindingPattern(name)) {
      for (const part of name.elements) {
        const key = (part.propertyName ?? part.name).text;
        if (factories.has(key)) factories.add(binding(part.name));
        if (refHooks.has(key)) refHooks.add(binding(part.name));
        if (stateHooks.has(key)) stateHooks.add(binding(part.name));
        if (key === '0' && isAdapterPair(source)) adapters.add(binding(part.name));
        if (key === 'current' && refFor(source)?.adapter) adapters.add(binding(part.name));
      }
      if (isAdapter(source)) bindSubscriber(name);
    } else if (ts.isIdentifier(name)) {
      if (isFactory(source)) factories.add(binding(name));
      if (refHooks.has(keyOf(source))) refHooks.add(binding(name));
      if (stateHooks.has(keyOf(source))) stateHooks.add(binding(name));
      if (isAdapterPair(source)) pairs.add(binding(name));
      const ref = refFor(source);
      if (ref) refs.set(binding(name), ref);
      if (isAdapter(source)) adapters.add(binding(name));
      if (isSubscriber(source)) subscribers.add(binding(name));
    } else {
      const owner = currentOwner(name);
      if (owner && ts.isIdentifier(owner) && isAdapter(source)) {
        // Aliases share the same cell, even when it was initialized with null.
        const ref = refFor(owner);
        if (ref) ref.adapter = true;
        else refs.set(binding(owner), { adapter: true });
      }
    }
  };
  const assignments = new Set([
    ts.SyntaxKind.EqualsToken,
    ts.SyntaxKind.QuestionQuestionEqualsToken,
    ts.SyntaxKind.BarBarEqualsToken,
    ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ]);
  const initializers = [];
  function collect(node) {
    if (ts.isTypeNode(node)) return;
    if (ts.isImportSpecifier(node) && node.propertyName) bind(node.name, node.propertyName);
    const local = ts.isVariableDeclaration(node) || ts.isParameter(node);
    const named = ts.isFunctionDeclaration(node) && node.name;
    if (local || named) declare(node.name);
    // Resolve a returned local before inspecting the enclosing initializer.
    ts.forEachChild(node, collect);
    if (named) {
      // A function declaration can follow its use. Also revisit after its locals.
      bind(node.name, node);
      initializers.push([node.name, node]);
    } else if (local && node.initializer) initializers.push([node.name, node.initializer]);
    else if (ts.isBinaryExpression(node) && assignments.has(node.operatorToken.kind))
      initializers.push([node.left, node.right]);
  }
  collect(tree);
  for (const [name, source] of initializers) bind(name, source);
  return { isSubscriber };
}
