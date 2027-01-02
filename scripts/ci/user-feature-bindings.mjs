// AST helpers, parameter-binding resolution, and call-site indexing for forwarded test IDs.
// Keeping these apart keeps both forwarding modules concise and within the file line limit.

const isUnwrap = (ts, n) =>
  ts.isParenthesizedExpression(n) ||
  ts.isAsExpression(n) ||
  ts.isSatisfiesExpression(n) ||
  ts.isNonNullExpression(n) ||
  ts.isTypeAssertionExpression(n);
export const unwrap = (ts, node) => {
  let cur = node;
  while (cur && isUnwrap(ts, cur)) cur = cur.expression;
  return cur;
};
/** Read a literal property key, including computed string keys such as `['id']`. */
export const keyOf = (ts, name) => {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  if (!ts.isComputedPropertyName(name)) return null;
  const inner = unwrap(ts, name.expression);
  return ts.isStringLiteralLike(inner) ? inner.text : null;
};
export const specKey = ({ target, prop, paramIndex, path }) =>
  JSON.stringify([target, prop ?? null, paramIndex ?? null, path]);
/** Omit internal AST handles before handing bindings from product analysis to test analysis. */
export const publicSpec = ({ target, prop, paramIndex, path }) => ({
  target,
  ...(prop !== undefined ? { prop } : {}),
  ...(paramIndex !== undefined ? { paramIndex } : {}),
  path,
});
const isTopLevel = (ts, fn) => {
  const p = fn.parent;
  return (
    ts.isSourceFile(p) || (ts.isVariableDeclaration(p) && ts.isSourceFile(p.parent?.parent?.parent))
  );
};
export const patternContains = (ts, name, target) =>
  ts.isIdentifier(name)
    ? name.text === target
    : (name.elements ?? []).some((el) => el.name && patternContains(ts, el.name, target));
/** Read a literal member name from `obj.prop` or `obj['prop']`. */
export const memberAccess = (ts, raw) => {
  const node = unwrap(ts, raw);
  if (ts.isPropertyAccessExpression(node)) return { target: node.expression, key: node.name.text };
  if (ts.isElementAccessExpression(node)) {
    const arg = unwrap(ts, node.argumentExpression);
    if (arg && ts.isStringLiteralLike(arg)) return { target: node.expression, key: arg.text };
  }
  return null;
};
/** Extract the root identifier and property-access chain from a forwarded expression. */
export const chainOf = (ts, raw) => {
  const path = [];
  let cur = unwrap(ts, raw);
  let access;
  while ((access = memberAccess(ts, cur))) {
    path.unshift(access.key);
    cur = unwrap(ts, access.target);
  }
  return cur && ts.isIdentifier(cur) ? { root: cur.text, node: cur, path } : null;
};

/** Match `<target>.map((item) => item.<field>)` so derived ID lists keep their template form. */
export const mappedField = (ts, node) => {
  const [first] = node.arguments;
  if (
    ts.isPropertyAccessExpression(node.expression) &&
    first &&
    ts.isArrowFunction(first) &&
    ts.isPropertyAccessExpression(first.body) &&
    ts.isIdentifier(first.body.expression) &&
    first.parameters[0]?.name.getText() === first.body.expression.text
  )
    return { target: node.expression.expression, field: first.body.name.text };
  return null;
};

const findEnclosingParam = (ts, node, root, nameOf) => {
  for (let at = node.parent; at; at = at.parent) {
    if (!ts.isFunctionLike(at)) continue;
    for (const [paramIndex, param] of at.parameters.entries()) {
      if (!patternContains(ts, param.name, root)) continue;
      const target = nameOf(at);
      if (!target) return null;
      const local = !isTopLevel(ts, at) && !/^[A-Z]/.test(target);
      const base = { target, paramIndex, fn: at, local };
      if (!ts.isObjectBindingPattern(param.name)) return base;
      const el = param.name.elements.find(
        (item) => item.name && patternContains(ts, item.name, root),
      );
      const prop =
        el && (keyOf(ts, el.propertyName) ?? (ts.isIdentifier(el.name) ? el.name.text : null));
      return prop ? { ...base, prop } : null;
    }
  }
  return null;
};

/** Build a forwarding binding when a `testID*` expression reads a param or prop of its owner. */
export function bindingOf(ts, node, nameOf, extraPath = []) {
  const chain = chainOf(ts, node);
  if (!chain) return null;
  const found = findEnclosingParam(ts, chain.node, chain.root, nameOf);
  if (!found) return null;
  const path = [...chain.path, ...extraPath];
  const { target, paramIndex, prop, fn, local } = found;
  if (prop !== undefined) return { target, prop, path, fn, local };
  if (paramIndex === 0 && /^[A-Z]/.test(target) && path.length > 0)
    return { target, prop: path[0], path: path.slice(1), fn, local };
  return { target, paramIndex, path, fn, local };
}

const walkBody = (ts, fn, visit) => {
  const walk = (node) => {
    visit(node);
    ts.forEachChild(node, walk);
  };
  if (fn?.body) walk(fn.body);
};

/** Gather RHS expressions assigned to a local variable (e.g., lazy store caching). */
export const collectAssignments = (ts, fn, name) => {
  const found = [];
  walkBody(ts, fn, (node) => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left) &&
      node.left.text === name
    )
      found.push(node.right);
  });
  return found;
};

/** Gather value arguments passed to `<mapName>.set(key, value)` inside a function body. */
export const collectMapValues = (ts, fn, mapName) => {
  const found = [];
  walkBody(ts, fn, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText() === mapName &&
      node.expression.name.text === 'set' &&
      node.arguments[1]
    )
      found.push(node.arguments[1]);
  });
  return found;
};

export const enclosingFunction = (ts, node) => {
  for (let at = node.parent; at; at = at.parent) if (ts.isFunctionLike(at)) return at;
  return null;
};

export const enclosingForOf = (ts, node, name) => {
  for (let at = node.parent; at; at = at.parent) {
    if (
      ts.isForOfStatement(at) &&
      ts.isVariableDeclarationList(at.initializer) &&
      at.initializer.declarations.some((d) => d.name && patternContains(ts, d.name, name))
    )
      return at.expression;
    if (ts.isFunctionLike(at)) break;
  }
  return null;
};

export const findJsxAttr = (ts, jsx, propName, contentOf) => {
  const attr = jsx.attributes.properties.find(
    (item) => ts.isJsxAttribute(item) && item.initializer && item.name.text === propName,
  );
  return attr ? contentOf(attr.initializer) : null;
};

/** Index JSX tags, direct calls, and `.map`/`.flatMap` callback sites once per parsed set. */
export function indexCallSites(ts, parsed) {
  const jsxByName = new Map();
  const callsByName = new Map();
  const mapsByFn = new Map();
  const push = (map, key, item) => map.set(key, [...(map.get(key) ?? []), item]);
  for (const file of parsed) {
    const aliases = new Map();
    for (const stmt of file.statements)
      for (const el of stmt.importClause?.namedBindings?.elements ?? [])
        aliases.set(el.name.text, (el.propertyName ?? el.name).text);
    const resolve = (name) => aliases.get(name) ?? name;
    const walk = (node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
        push(jsxByName, resolve(node.tagName.getText().split('.').at(-1)), node);
      else if (ts.isCallExpression(node)) {
        if (ts.isIdentifier(node.expression))
          push(callsByName, resolve(node.expression.text), node);
        else if (
          ts.isPropertyAccessExpression(node.expression) &&
          /^(?:map|flatMap)$/.test(node.expression.name.text) &&
          node.arguments[0] &&
          ts.isIdentifier(node.arguments[0])
        )
          push(mapsByFn, resolve(node.arguments[0].text), {
            ref: node.arguments[0],
            receiver: node.expression.expression,
          });
      }
      ts.forEachChild(node, walk);
    };
    walk(file);
  }
  return { jsxByName, callsByName, mapsByFn };
}

const EXACT_TEST_ID = /^testID(?:s|Prefix)?$/;
const UI_SIBLING_KEY =
  /^(?:on[A-Z]|accessibility[A-Z]|closeAccessibilityLabel$|systemImageName$|aria-|accessible$|importantForAccessibility$|pointerEvents$|selectable$|style$)/;
const isDerefObject = (ts, obj) => {
  let cur = obj;
  while (cur?.parent && isUnwrap(ts, cur.parent)) cur = cur.parent;
  return Boolean(
    cur?.parent &&
    (ts.isPropertyAccessExpression(cur.parent) || ts.isElementAccessExpression(cur.parent)) &&
    cur.parent.expression === cur,
  );
};
const hasUiSibling = (ts, obj) =>
  ts.isObjectLiteralExpression(obj) &&
  obj.properties.some((p) => UI_SIBLING_KEY.test(keyOf(ts, p.name) ?? ''));
/** Return an identifier expression only for UI declarations, excluding non-UI domain objects. */
export function uiIdentifierValue(ts, node, name, { isTsx, strict, pattern }) {
  if (!pattern.test(name)) return null;
  if (ts.isJsxAttribute(node)) return node.initializer ?? null;
  if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
    const value = ts.isShorthandPropertyAssignment(node) ? node.name : node.initializer;
    if (!value || isDerefObject(ts, node.parent)) return null;
    return strict || isTsx || (EXACT_TEST_ID.test(name) && hasUiSibling(ts, node.parent))
      ? value
      : null;
  }
  return (isTsx || strict) &&
    (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node))
    ? (node.initializer ?? null)
    : null;
}
