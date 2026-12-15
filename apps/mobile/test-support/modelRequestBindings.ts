import ts from 'typescript';

type Value = ts.Expression | undefined;

function unwrap(value: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(value) ||
    ts.isAsExpression(value) ||
    ts.isTypeAssertionExpression(value) ||
    ts.isSatisfiesExpression(value) ||
    ts.isNonNullExpression(value)
  )
    value = value.expression;
  return value;
}

export function callName(call: ts.CallExpression) {
  const callee = unwrap(call.expression);
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  if (
    ts.isElementAccessExpression(callee) &&
    ts.isStringLiteral(callee.argumentExpression)
  )
    return callee.argumentExpression.text;
  return '';
}

type Factory =
  ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;

/** One environment per dispatch. Two invocations can use the same return
 * literal but pass different tool lists. A forwarded, unknown argument must
 * stay opaque, whereas an omitted argument is known to be undefined. */
export function modelRequestBindings(
  member: (object: ts.ObjectLiteralExpression, name: string) => Value,
) {
  const parameters = new Map<ts.ParameterDeclaration, ts.Expression>();
  const producers = new Map<ts.Expression, ts.CallExpression>();

  function namedPart(pattern: ts.BindingName, id: ts.Identifier) {
    return ts.isObjectBindingPattern(pattern)
      ? pattern.elements.find(
          part => ts.isIdentifier(part.name) && part.name.text === id.text,
        )
      : undefined;
  }

  function destructured(
    part: ts.BindingElement,
    input: Value,
    seen: Set<ts.Expression>,
  ): Value {
    const key = part.propertyName ?? part.name;
    if (
      part.dotDotDotToken ||
      !(ts.isIdentifier(key) || ts.isStringLiteral(key))
    )
      return;
    const object = localValue(input, new Set(seen));
    if (!object || !ts.isObjectLiteralExpression(object)) return;
    const value = member(object, key.text);
    const resolved = part.initializer && localValue(value, new Set(seen));
    return resolved && isUndefined(resolved) ? part.initializer : value;
  }

  /** Look up a local value in its own lexical scope. An argument received
   * from the caller is opaque: forwarding it is not a new model request. */
  function binding(
    id: ts.Identifier,
    seen: Set<ts.Expression>,
  ): Value | ts.FunctionDeclaration {
    for (let scope: ts.Node = id.parent; scope; scope = scope.parent) {
      if (ts.isFunctionLike(scope)) {
        for (const parameter of scope.parameters) {
          const { name } = parameter;
          if (ts.isIdentifier(name) && name.text === id.text)
            return parameters.get(parameter);
          const part = namedPart(name, id);
          if (part) return destructured(part, parameters.get(parameter), seen);
        }
      }
      if (!ts.isSourceFile(scope) && !ts.isBlock(scope)) continue;
      for (const statement of scope.statements) {
        if (
          ts.isFunctionDeclaration(statement) &&
          statement.name?.text === id.text
        )
          return statement;
        if (!ts.isVariableStatement(statement)) continue;
        for (const item of statement.declarationList.declarations) {
          if (ts.isIdentifier(item.name) && item.name.text === id.text)
            return item.initializer;
          const part = namedPart(item.name, id);
          if (!part) continue;
          // The request resolver unwraps payload after resolving named imports.
          if ((part.propertyName ?? part.name).getText() === 'payload')
            return item.initializer;
          return destructured(part, item.initializer, seen);
        }
      }
    }
    return;
  }

  function isUndefined(value: ts.Expression) {
    return (
      (ts.isIdentifier(value) && value.text === 'undefined') ||
      ts.isVoidExpression(value)
    );
  }

  function returnedValue(
    fn: Factory,
    call?: ts.CallExpression,
    seen = new Set<ts.Expression>(),
  ): Value {
    if (call) {
      const resolve = (arg: Value) => localValue(arg, new Set(seen));
      const args = call.arguments.flatMap(arg => {
        if (!ts.isSpreadElement(arg)) return [arg];
        const array = resolve(arg.expression);
        return array && ts.isArrayLiteralExpression(array)
          ? [...array.elements]
          : [arg];
      });
      // A dynamic spread makes this position and all later ones unknown.
      const spread = args.findIndex(ts.isSpreadElement);
      fn.parameters.forEach((parameter, index) => {
        if (spread >= 0 && index >= spread) {
          parameters.delete(parameter);
          return;
        }
        const arg = parameter.dotDotDotToken
          ? ts.factory.createArrayLiteralExpression(args.slice(index))
          : resolve(args[index]);
        parameters.set(
          parameter,
          !arg || isUndefined(arg)
            ? (resolve(parameter.initializer) ??
                ts.factory.createIdentifier('undefined'))
            : arg,
        );
      });
    }
    const body = fn.body;
    return body && ts.isBlock(body)
      ? body.statements.find(ts.isReturnStatement)?.expression
      : body;
  }

  /** Follow local aliases and request factories without evaluating user code.
   * Opaque calls and parameters still belong to their caller. */
  function localValue(input: Value, seen = new Set<ts.Expression>()): Value {
    let expr = input && unwrap(input);
    let site: ts.CallExpression | undefined;
    while (expr && !seen.has(expr)) {
      seen.add(expr);
      let init: Value;
      if (ts.isIdentifier(expr)) {
        const bound = binding(expr, seen);
        if (bound && !ts.isFunctionDeclaration(bound)) init = bound;
      } else if (ts.isCallExpression(expr)) {
        const callee = localValue(expr.expression, seen);
        const fn =
          callee && ts.isIdentifier(callee) ? binding(callee, seen) : callee;
        if (
          fn &&
          (ts.isArrowFunction(fn) ||
            ts.isFunctionExpression(fn) ||
            ts.isFunctionDeclaration(fn))
        ) {
          site ??= expr;
          init = returnedValue(fn, expr, seen);
        }
      }
      if (!init) break;
      expr = unwrap(init);
    }
    if (expr && site) producers.set(expr, site);
    return expr;
  }

  return {
    localValue,
    returnedValue,
    siteOf: (node: ts.Expression) => producers.get(node) ?? node,
  };
}
