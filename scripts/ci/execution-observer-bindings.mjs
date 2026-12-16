import ts from 'typescript';

export const property = (node) => node.name?.text ?? node.argumentExpression?.text ?? node.text;

// A local variable can carry the adapter, its factory or its subscriber.
// Only the subscription is an observer. Asking the adapter for access is not.
export function executionBindings() {
  // Resolve a local by declaration so two components can both name a ref "events".
  const scopes = new Map();
  const declare = (name) => {
    if (!ts.isIdentifier(name)) {
      for (const part of name.elements) if (ts.isBindingElement(part)) declare(part.name);
      return;
    }
    const owner = ts.findAncestor(
      name,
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
  const refs = new Map();
  const currentOwner = (node) =>
    (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
    property(node) === 'current' &&
    ts.skipOuterExpressions(node.expression);
  // Follow the value held by the ref, not the name of an arbitrary .current store.
  const refFor = (value) => {
    const node = ts.skipOuterExpressions(value);
    if (ts.isIdentifier(node)) return refs.get(binding(node));
    if (
      ts.isCallExpression(node) &&
      refHooks.has(property(ts.skipOuterExpressions(node.expression)))
    ) {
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
    if (!ts.isCallExpression(node)) return ts.isIdentifier(node) && adapters.has(binding(node));
    const method = property(ts.skipOuterExpressions(node.expression));
    if (factories.has(method)) return true;
    if (method !== 'useMemo' || !node.arguments.length) return false;
    const make = ts.skipOuterExpressions(node.arguments[0]);
    return factories.has(property(make)) || (ts.isArrowFunction(make) && isAdapter(make.body));
  };
  const isSubscriber = (value) => {
    const node = ts.skipOuterExpressions(value);
    if (ts.isIdentifier(node)) return subscribers.has(binding(node));
    return property(node) === 'subscribe' && !!node.expression && isAdapter(node.expression);
  };
  const bind = (name, value) => {
    const source = ts.skipOuterExpressions(value);
    if (ts.isObjectBindingPattern(name)) {
      for (const part of name.elements) {
        const key = (part.propertyName ?? part.name).text;
        if (factories.has(key)) factories.add(part.name.text);
        if (refHooks.has(key)) refHooks.add(part.name.text);
        if (key === 'current' && refFor(source)?.adapter) adapters.add(binding(part.name));
        if (key === 'subscribe' && isAdapter(source)) subscribers.add(binding(part.name));
      }
    } else if (ts.isIdentifier(name)) {
      if (factories.has(property(source))) factories.add(name.text);
      if (refHooks.has(property(source))) refHooks.add(name.text);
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
  return { declare, bind, isSubscriber };
}
