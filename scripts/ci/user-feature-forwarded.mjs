// Follows test identifier values only along the specific component props and function parameters
// that consume them, so unrelated objects with the same field name (such as event `id: 'back'`)
// cannot promote test-only identifiers into the product feature list.

import {
  bindingOf,
  collectAssignments,
  collectMapValues,
  enclosingForOf,
  enclosingFunction,
  findJsxAttr,
  indexCallSites,
  keyOf,
  memberAccess,
  publicSpec,
  specKey,
  unwrap,
} from './user-feature-bindings.mjs';

const MAX_DEPTH = 14;
const EMPTY = { forms: [], handsOn: false };

const isForwardedMatch = (form, strict) =>
  typeof form[0] === 'string' && (strict || form.length === 1 || /\w[-_.:]$/.test(form[0]));

const mergeResults = (results) => ({
  forms: results.flatMap((r) => r.forms),
  handsOn: results.some((r) => r.handsOn),
});

/**
 * Evaluate identifier forms reachable through forwarding `bindings`. Each bound argument keeps its
 * caller scope so same-named parameters (such as `descriptor`) never shadow one another.
 */
export function collectForwarded(ts, parsed, bindings, helpers, skipIndex = false) {
  const { formsOf, declarationOf, nameOf, contentOf, strict } = helpers;
  const { jsxByName, callsByName, mapsByFn } = skipIndex
    ? { jsxByName: new Map(), callsByName: new Map(), mapsByFn: new Map() }
    : indexCallSites(ts, parsed);
  const visited = new Set();
  const queue = [];
  const enqueue = (spec) => {
    const key = specKey(spec);
    if (!visited.has(key)) {
      visited.add(key);
      queue.push(spec);
    }
  };
  for (const spec of bindings) enqueue(spec);

  const readReturnedPath = (fn, path, scope, seen, allowEnqueue) => {
    if (!fn.body) return EMPTY;
    if (!ts.isBlock(fn.body)) return readPath(fn.body, path, scope, seen, allowEnqueue);
    const out = [];
    const walk = (item) => {
      if (ts.isReturnStatement(item) && item.expression) {
        out.push(readPath(item.expression, path, scope, seen, allowEnqueue));
        const ret = unwrap(ts, item.expression);
        if (ts.isArrayLiteralExpression(ret))
          for (const el of ret.elements) {
            const inner = ts.isSpreadElement(el) ? unwrap(ts, el.expression) : null;
            if (
              inner &&
              ts.isCallExpression(inner) &&
              ts.isPropertyAccessExpression(inner.expression) &&
              inner.expression.name.text === 'values'
            )
              for (const val of collectMapValues(ts, fn, inner.expression.expression.getText()))
                out.push(readPath(val, path, scope, seen, allowEnqueue));
          }
      } else if (!ts.isFunctionLike(item)) ts.forEachChild(item, walk);
    };
    walk(fn.body);
    return mergeResults(out);
  };

  // Evaluate leaf expressions at depth 0 so long forwarding chains do not trigger formsOf's cutoff.
  const evalLeaf = (node, scope, seen) => {
    if (ts.isStringLiteralLike(node)) return { forms: [[node.text]], handsOn: false };
    const values = new Map();
    for (const [name, bound] of scope.exprs) {
      const boundForms = readPath(
        bound.node,
        [],
        { ...bound.scope, depth: scope.depth + 1 },
        seen,
        false,
      ).forms;
      values.set(name, boundForms);
    }
    const forms = formsOf(node, { values, depth: 0 });
    const handsOn = strict && forms.some((f) => f.length === 1 && f[0] === null);
    return { forms: forms.filter((f) => isForwardedMatch(f, strict)), handsOn };
  };

  function readPath(raw, path, scope, visitedExprs, allowEnqueue = true) {
    const node = unwrap(ts, raw);
    if (!node || scope.depth > MAX_DEPTH || visitedExprs.has(node)) return EMPTY;
    const seen = new Set(visitedExprs).add(node);
    const next = { ...scope, depth: scope.depth + 1 };
    const go = (item, rest = path, s = next) => readPath(item, rest, s, seen, allowEnqueue);

    if (path.length === 0) {
      const access = memberAccess(ts, node);
      if (access) {
        const peeled = go(access.target, [access.key]);
        if (peeled.forms.length || peeled.handsOn) return peeled;
      }
      if (ts.isIdentifier(node) && scope.exprs.has(node.text)) {
        const b = scope.exprs.get(node.text);
        return go(b.node, [], { ...b.scope, depth: next.depth });
      }
      return evalLeaf(node, scope, seen);
    }

    const [head, ...tail] = path;
    if (ts.isObjectLiteralExpression(node))
      return mergeResults(
        node.properties.map((p) => {
          if (ts.isSpreadAssignment(p)) return go(p.expression, path);
          if (ts.isPropertyAssignment(p) && keyOf(ts, p.name) === head)
            return go(p.initializer, tail);
          if (ts.isShorthandPropertyAssignment(p) && p.name.text === head) return go(p.name, tail);
          return EMPTY;
        }),
      );
    if (ts.isArrayLiteralExpression(node))
      return mergeResults(
        node.elements.map((el) => go(ts.isSpreadElement(el) ? el.expression : el, path)),
      );
    if (ts.isConditionalExpression(node))
      return mergeResults([go(node.whenTrue), go(node.whenFalse)]);
    if (ts.isBinaryExpression(node)) {
      const k = node.operatorToken.kind;
      if (k === ts.SyntaxKind.AmpersandAmpersandToken) return go(node.right);
      if (k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.QuestionQuestionToken)
        return mergeResults([go(node.left), go(node.right)]);
    }
    const access = memberAccess(ts, node);
    if (access) return go(access.target, [access.key, ...path]);
    if (ts.isElementAccessExpression(node)) {
      const target = unwrap(ts, node.expression);
      const decl = ts.isIdentifier(target) ? declarationOf(target.text, target) : null;
      const source = decl && ts.isVariableDeclaration(decl) ? unwrap(ts, decl.initializer) : target;
      if (source && ts.isObjectLiteralExpression(source))
        return mergeResults(
          source.properties.map((p) =>
            ts.isSpreadAssignment(p)
              ? go(p.expression, path)
              : ts.isPropertyAssignment(p)
                ? go(p.initializer, path)
                : EMPTY,
          ),
        );
      return go(node.expression, path);
    }
    if (ts.isIdentifier(node)) {
      if (scope.exprs.has(node.text)) {
        const b = scope.exprs.get(node.text);
        return go(b.node, path, { ...b.scope, depth: next.depth });
      }
      const decl = declarationOf(node.text, node);
      if (decl && ts.isVariableDeclaration(decl)) {
        const out = decl.initializer ? [go(decl.initializer, path)] : [];
        const fn = enclosingFunction(ts, decl);
        if (fn) for (const rhs of collectAssignments(ts, fn, node.text)) out.push(go(rhs, path));
        return mergeResults(out);
      }
      const forOfSource = enclosingForOf(ts, node, node.text);
      if (forOfSource) return go(forOfSource, path);
      const outer = allowEnqueue && bindingOf(ts, node, nameOf, path);
      if (outer) enqueue(outer);
      return EMPTY;
    }
    if (ts.isCallExpression(node)) {
      const {
        expression: callee,
        arguments: [first],
      } = node;
      if (ts.isIdentifier(callee) && callee.text === 'useMemo' && first && ts.isFunctionLike(first))
        return readReturnedPath(first, path, next, seen, allowEnqueue);
      if (ts.isPropertyAccessExpression(callee)) {
        if (/^(?:find|filter|slice|concat)$/.test(callee.name.text))
          return go(callee.expression, path);
        if (/^(?:map|flatMap)$/.test(callee.name.text) && first && ts.isFunctionLike(first))
          return readReturnedPath(first, path, next, seen, allowEnqueue);
      }
      if (ts.isIdentifier(callee)) {
        const item = declarationOf(callee.text, callee);
        const fn = item && ts.isVariableDeclaration(item) ? item.initializer : item;
        if (fn && ts.isFunctionLike(fn)) {
          const exprs = new Map();
          fn.parameters.forEach((p, at) => {
            if (ts.isIdentifier(p.name) && node.arguments[at])
              exprs.set(p.name.text, { node: node.arguments[at], scope: next });
          });
          return readReturnedPath(fn, path, { exprs, depth: next.depth }, seen, allowEnqueue);
        }
      }
    }
    return EMPTY;
  }

  const forms = [];
  const handsOnFiles = new Set();
  for (const spec of queue) {
    const scope = { exprs: new Map(), depth: 0 };
    const record = (result, file) => {
      forms.push(...result.forms);
      if (result.handsOn) handsOnFiles.add(file);
    };
    if (spec.prop !== undefined)
      for (const jsx of jsxByName.get(spec.target) ?? []) {
        const attr = findJsxAttr(ts, jsx, spec.prop, contentOf);
        if (attr) record(readPath(attr, spec.path, scope, new Set()), jsx.getSourceFile());
      }
    for (const call of callsByName.get(spec.target) ?? []) {
      if (spec.fn && declarationOf(call.expression.text, call) !== spec.fn) continue;
      if (spec.prop !== undefined && call.arguments[0])
        record(
          readPath(call.arguments[0], [spec.prop, ...spec.path], scope, new Set()),
          call.getSourceFile(),
        );
      else if (spec.paramIndex !== undefined && call.arguments[spec.paramIndex])
        record(
          readPath(call.arguments[spec.paramIndex], spec.path, scope, new Set()),
          call.getSourceFile(),
        );
    }
    if (spec.paramIndex === 0)
      for (const { ref, receiver } of mapsByFn.get(spec.target) ?? [])
        if (!spec.fn || declarationOf(ref.text, ref) === spec.fn)
          record(readPath(receiver, spec.path, scope, new Set()), receiver.getSourceFile());
  }
  return {
    forms,
    handsOnFiles,
    handed: queue.filter((spec) => !spec.local).map(publicSpec),
    readPath: (expr, path) => readPath(expr, path, { exprs: new Map(), depth: 0 }, new Set()),
  };
}
