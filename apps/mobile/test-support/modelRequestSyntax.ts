import ts from 'typescript';
import { callName, modelRequestBindings } from './modelRequestBindings';

type Value = ts.Expression | undefined;

// These private functions are one-of-one output formats, not tools the
// assistant can use to read or write data. Any additional tool ends the exemption.
const selectorOutputs = new Set([
  'propose_conversation_template',
  'remember-health-summary-section',
  'classify-memory-request',
]);

type Tools = 'empty' | 'selector' | 'offered';

export function modelRequestSyntax() {
  const bindings = modelRequestBindings(knownMember);
  const { localValue } = bindings;
  function knownMember(object: ts.ObjectLiteralExpression, name: string) {
    return (
      field(object, name) ??
      (locallyAssembled(object)
        ? ts.factory.createIdentifier('undefined')
        : undefined)
    );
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
  function locallyAssembled(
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
  function field(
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

  function isSelector(value: ts.Expression): boolean {
    const tool = localValue(value);
    if (!tool || !ts.isObjectLiteralExpression(tool)) return false;
    const name = localValue(field(tool, 'name'));
    return (
      !!name && ts.isStringLiteralLike(name) && selectorOutputs.has(name.text)
    );
  }

  /** A branch with no tools is enough to put the step in the inventory.
   * Do not assume an unknown array provided by another scope is empty. */
  function toolList(value: Value, parents = new Set<ts.Expression>()): Tools {
    const expr = localValue(value);
    if (
      !expr ||
      ts.isVoidExpression(expr) ||
      (ts.isIdentifier(expr) && expr.text === 'undefined')
    )
      return 'empty';
    if (parents.has(expr)) return 'offered';
    const path = new Set(parents).add(expr);
    if (
      ts.isPropertyAccessExpression(expr) ||
      ts.isElementAccessExpression(expr)
    ) {
      const object = localValue(expr.expression);
      if (!object || !ts.isObjectLiteralExpression(object)) return 'offered';
      const key = ts.isPropertyAccessExpression(expr)
        ? expr.name.text
        : ts.isStringLiteralLike(expr.argumentExpression)
          ? expr.argumentExpression.text
          : undefined;
      if (!key) return 'offered';
      const property = knownMember(object, key);
      return property ? toolList(property, path) : 'offered';
    }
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

  function withoutOfferedTools(object: ts.ObjectLiteralExpression): boolean {
    return toolList(field(object, 'tools')) !== 'offered';
  }

  return { ...bindings, locallyAssembled, field, withoutOfferedTools };
}
