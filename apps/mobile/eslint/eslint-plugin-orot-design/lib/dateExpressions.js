'use strict';

const {
  findBinding,
  keyName,
  propertyKey,
  staticString,
  unwrap,
} = require('./ast');
const {
  accessPath,
  resolveValue,
  samePath,
  singleInitializer,
} = require('./moduleAccess');

const DATE_OPTIONS = new Set([
  'calendar',
  'dateStyle',
  'day',
  'dayPeriod',
  'era',
  'fractionalSecondDigits',
  'hour',
  'hour12',
  'hourCycle',
  'minute',
  'month',
  'second',
  'timeStyle',
  'timeZone',
  'timeZoneName',
  'weekday',
  'year',
]);
const GETTERS = new Map([
  ['getFullYear', 'year'],
  ['getUTCFullYear', 'year'],
  ['getMonth', 'month'],
  ['getUTCMonth', 'month'],
  ['getDate', 'day'],
  ['getUTCDate', 'day'],
]);

/** Return true for `Date`, alone or in a union such as `Date | undefined`. */
function isDateType(type) {
  if (!type) return false;
  if (type.type === 'TSUnionType') return type.types.some(isDateType);
  return type.type === 'TSTypeReference' && keyName(type.typeName) === 'Date';
}

/** Return true only when this file shows the value is a Date; the lint run has no type data. */
function isProvenDate(node, scope) {
  const value = unwrap(node);
  if (!value) return false;
  if (value.type === 'NewExpression')
    return samePath(accessPath(value.callee, scope), ['Date']);
  if (value.type === 'LogicalExpression')
    return isProvenDate(value.left, scope) || isProvenDate(value.right, scope);
  if (value.type === 'ConditionalExpression')
    return (
      isProvenDate(value.consequent, scope) ||
      isProvenDate(value.alternate, scope)
    );
  if (value.type === 'MemberExpression')
    return samePath(accessPath(value, scope), ['Date', 'prototype']);
  if (value.type !== 'Identifier') return false;
  const variable = findBinding(scope, value.name);
  if (!variable) return false;
  const annotated = variable.identifiers.some(
    name =>
      name.typeAnnotation && isDateType(name.typeAnnotation.typeAnnotation),
  );
  if (annotated) return true;
  const declaration = singleInitializer(variable);
  return (
    !!declaration &&
    declaration.id.type === 'Identifier' &&
    isProvenDate(declaration.init, variable.scope)
  );
}

/** Return true when formatting options contain a field that only dates accept. */
function hasDateOptions(node, scope) {
  const options = resolveValue(node, scope);
  return (
    !!options &&
    options.type === 'ObjectExpression' &&
    options.properties.some(
      property =>
        property.type === 'Property' && DATE_OPTIONS.has(propertyKey(property)),
    )
  );
}

/** Collect the date getters and padding an expression uses, through local names and helpers. */
function dateParts(
  node,
  scope,
  visitorKeys,
  found = new Set(),
  seen = new Set(),
) {
  if (!node || seen.has(node)) return found;
  seen.add(node);
  const visit = (child, from = scope) =>
    dateParts(child, from, visitorKeys, found, seen);
  if (node.type === 'Identifier') {
    const variable = findBinding(scope, node.name);
    const definition = variable && variable.defs[0];
    if (definition && definition.type === 'FunctionName')
      visit(definition.node.body, variable.scope);
    const declaration = singleInitializer(variable);
    if (declaration && declaration.id.type === 'Identifier')
      visit(declaration.init, variable.scope);
    return found;
  }
  if (node.type === 'MemberExpression') {
    const name = node.computed
      ? staticString(node.property)
      : keyName(node.property);
    if (GETTERS.has(name)) found.add(GETTERS.get(name));
    if (name === 'padStart') found.add('padded');
    visit(node.object);
    if (node.computed) visit(node.property);
    return found;
  }
  for (const key of visitorKeys[node.type] || []) {
    const child = node[key];
    if (Array.isArray(child)) child.forEach(item => visit(item));
    else visit(child);
  }
  return found;
}

/** Split `a + '-' + b` into operands. */
function operands(node) {
  const value = unwrap(node);
  return value.type === 'BinaryExpression' && value.operator === '+'
    ? [...operands(value.left), ...operands(value.right)]
    : [value];
}

/** Return the values a string joins with single hyphens, plus wrappers applied to all of them. */
function hyphenatedRuns(node, scope) {
  if (node.type === 'TemplateLiteral') {
    const runs = [[]];
    node.expressions.forEach((expression, index) => {
      if (index && node.quasis[index].value.cooked !== '-') runs.push([]);
      runs[runs.length - 1].push(expression);
    });
    return { runs, wrappers: [] };
  }
  if (node.type === 'BinaryExpression') {
    const runs = [[]];
    let joined = true;
    for (const operand of operands(node)) {
      if (staticString(operand) === '-') {
        joined = true;
        continue;
      }
      if (!joined) runs.push([]);
      runs[runs.length - 1].push(operand);
      joined = false;
    }
    return { runs, wrappers: [] };
  }
  // `[year, month, day].map(pad).join('-')`: unwrap array methods down to the literal list.
  const wrappers = [];
  let list = resolveValue(node.callee.object, scope);
  while (
    list &&
    list.type === 'CallExpression' &&
    list.callee.type === 'MemberExpression'
  ) {
    wrappers.push(...list.arguments);
    list = resolveValue(list.callee.object, scope);
  }
  return {
    runs: list && list.type === 'ArrayExpression' ? [list.elements] : [],
    wrappers,
  };
}

/**
 * Return true for a padded `YYYY-MM-DD` built from the date getters. Year, month and day must be
 * neighbouring parts, so a finished key joined with an unrelated padded id is not mistaken for one.
 */
function isAssembledDateKey(node, scope, visitorKeys) {
  const { runs, wrappers } = hyphenatedRuns(node, scope);
  const wrapped = wrappers.some(wrapper =>
    dateParts(wrapper, scope, visitorKeys).has('padded'),
  );
  return runs.some(run => {
    const parts = run.map(part => dateParts(part, scope, visitorKeys));
    const only = (part, name) =>
      !!part &&
      ['year', 'month', 'day'].every(
        field => part.has(field) === (field === name),
      );
    return parts.some(
      (part, index) =>
        only(part, 'year') &&
        only(parts[index + 1], 'month') &&
        only(parts[index + 2], 'day') &&
        (wrapped ||
          parts[index + 1].has('padded') ||
          parts[index + 2].has('padded')),
    );
  });
}

module.exports = { hasDateOptions, isAssembledDateKey, isProvenDate };
