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

/** Look up a local value in its own lexical scope. An argument received
 * from the caller is opaque: forwarding it is not a new model request. */
function binding(id: ts.Identifier): Value | ts.FunctionDeclaration {
  for (let scope: ts.Node = id.parent; scope; scope = scope.parent) {
    if (
      ts.isFunctionLike(scope) &&
      scope.parameters.some(
        p => ts.isIdentifier(p.name) && p.name.text === id.text,
      )
    )
      return;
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
        if (
          ts.isObjectBindingPattern(item.name) &&
          item.name.elements.some(
            part =>
              ts.isIdentifier(part.name) &&
              part.name.text === id.text &&
              (part.propertyName ?? part.name).getText() === 'payload',
          )
        )
          return item.initializer;
      }
    }
  }
  return;
}

export function returnedValue(body?: ts.ConciseBody): Value {
  return body && ts.isBlock(body)
    ? body.statements.find(ts.isReturnStatement)?.expression
    : body;
}

/** Follow local aliases and request factories without evaluating user code.
 * Opaque calls and parameters still belong to their caller. */
export function localValue(
  input: Value,
  seen = new Set<ts.Expression>(),
): Value {
  let expr = input && unwrap(input);
  while (expr && !seen.has(expr)) {
    seen.add(expr);
    let init: Value;
    if (ts.isIdentifier(expr)) {
      const bound = binding(expr);
      if (bound && !ts.isFunctionDeclaration(bound)) init = bound;
    } else if (ts.isCallExpression(expr)) {
      const callee = localValue(expr.expression, seen);
      const fn = callee && ts.isIdentifier(callee) ? binding(callee) : callee;
      if (
        fn &&
        (ts.isArrowFunction(fn) ||
          ts.isFunctionExpression(fn) ||
          ts.isFunctionDeclaration(fn))
      )
        init = returnedValue(fn.body);
    }
    if (!init) break;
    expr = unwrap(init);
  }
  return expr;
}

function spreadObject(member: ts.SpreadAssignment) {
  let source = localValue(member.expression);
  if (
    source &&
    ts.isCallExpression(source) &&
    callName(source) === 'executionOptions'
  )
    source = localValue(source.arguments[0]);
  return source && ts.isObjectLiteralExpression(source) ? source : undefined;
}

/** A wrapper can override a task or provider while inheriting the request
 * and tools from its caller. A spread of a local literal owns its fields. */
export function locallyAssembled(
  object: ts.ObjectLiteralExpression,
  parents = new Set<ts.ObjectLiteralExpression>(),
): boolean {
  if (parents.has(object)) return false;
  const path = new Set(parents).add(object);
  return object.properties.every(member => {
    if (!ts.isSpreadAssignment(member)) return true;
    const source = spreadObject(member);
    return !!source && locallyAssembled(source, path);
  });
}

/** Request identity and tool availability must see the same effective fields.
 * Later keys override earlier keys, including those inside local spreads. */
export function field(
  object: ts.ObjectLiteralExpression,
  name: string,
  seen = new Set<ts.ObjectLiteralExpression>(),
): Value {
  if (seen.has(object)) return;
  seen.add(object);
  for (const member of [...object.properties].reverse()) {
    if (ts.isSpreadAssignment(member)) {
      const source = spreadObject(member);
      if (source) {
        const value = field(source, name, seen);
        if (value) return value;
      }
      continue;
    }
    const key = member.name;
    if (
      key &&
      (ts.isIdentifier(key) || ts.isStringLiteral(key)) &&
      key.text === name
    ) {
      if (ts.isPropertyAssignment(member)) return member.initializer;
      if (ts.isShorthandPropertyAssignment(member)) return member.name;
    }
  }
  return;
}

// These private functions are one-of-one output formats, not tools the
// assistant can use to read or write data. Any additional tool ends the exemption.
const selectorOutputs = new Set([
  'propose_conversation_template',
  'remember-health-summary-section',
  'classify-memory-request',
]);

function isSelector(value: ts.Expression): boolean {
  const tool = localValue(value);
  if (!tool || !ts.isObjectLiteralExpression(tool)) return false;
  const name = localValue(field(tool, 'name'));
  return (
    !!name && ts.isStringLiteralLike(name) && selectorOutputs.has(name.text)
  );
}

type Tools = 'empty' | 'selector' | 'offered';

/** A branch with no tools is enough to put the step in the inventory.
 * Do not assume an unknown array provided by another scope is empty. */
function toolList(value: Value, parents = new Set<ts.Expression>()): Tools {
  const expr = localValue(value);
  if (!expr || (ts.isIdentifier(expr) && expr.text === 'undefined'))
    return 'empty';
  if (parents.has(expr)) return 'offered';
  const path = new Set(parents).add(expr);
  if (ts.isConditionalExpression(expr)) {
    const branches = [
      toolList(expr.whenTrue, path),
      toolList(expr.whenFalse, path),
    ];
    if (branches.includes('empty')) return 'empty';
    return branches.includes('selector') ? 'selector' : 'offered';
  }
  if (!ts.isArrayLiteralExpression(expr)) return 'offered';
  let tools: Tools = 'empty';
  for (const element of expr.elements) {
    const part = ts.isSpreadElement(element)
      ? toolList(element.expression, path)
      : isSelector(element)
        ? 'selector'
        : 'offered';
    if (part === 'empty') continue;
    if (tools !== 'empty' || part === 'offered') return 'offered';
    tools = part;
  }
  return tools;
}

export function withoutOfferedTools(
  object: ts.ObjectLiteralExpression,
): boolean {
  return toolList(field(object, 'tools')) !== 'offered';
}
