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
function binding(id: ts.Identifier): Value {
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

export function localValue(input: Value): Value {
  const seen = new Set<ts.Expression>();
  let expr = input && unwrap(input);
  while (expr && ts.isIdentifier(expr) && !seen.has(expr)) {
    seen.add(expr);
    const init = binding(expr);
    if (!init) break;
    expr = unwrap(init);
  }
  return expr;
}

export function field(object: ts.ObjectLiteralExpression, name: string): Value {
  for (const member of [...object.properties].reverse()) {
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

function absent(value: Value): boolean {
  const expr = localValue(value);
  if (!expr || (ts.isIdentifier(expr) && expr.text === 'undefined'))
    return true;
  if (ts.isConditionalExpression(expr))
    return absent(expr.whenTrue) || absent(expr.whenFalse);
  if (!ts.isArrayLiteralExpression(expr)) return false;
  if (expr.elements.length === 0) return true;
  const tool = localValue(expr.elements[0]);
  if (
    expr.elements.length !== 1 ||
    !tool ||
    !ts.isObjectLiteralExpression(tool)
  )
    return false;
  const name = localValue(field(tool, 'name'));
  return (
    !!name && ts.isStringLiteralLike(name) && selectorOutputs.has(name.text)
  );
}

/** A tool property on a locally assembled options object also counts when
 * the feature passes those options to the workflow via a spread. */
export function withoutOfferedTools(
  object: ts.ObjectLiteralExpression,
): boolean {
  const seen = new Set<ts.ObjectLiteralExpression>();
  function findTools(node: ts.ObjectLiteralExpression): Value {
    if (seen.has(node)) return;
    seen.add(node);
    for (const member of [...node.properties].reverse()) {
      if (ts.isSpreadAssignment(member)) {
        let source = localValue(member.expression);
        if (
          source &&
          ts.isCallExpression(source) &&
          callName(source) === 'executionOptions'
        )
          source = localValue(source.arguments[0]);
        if (source && ts.isObjectLiteralExpression(source)) {
          const tools = findTools(source);
          if (tools) return tools;
        }
      } else if (
        member.name &&
        (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)) &&
        member.name.text === 'tools'
      ) {
        return field(node, 'tools');
      }
    }
    return;
  }
  return absent(findTools(object));
}
