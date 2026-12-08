'use strict';

/** Return a property or JSX attribute name, or undefined for computed keys. */
function keyName(node) {
  if (!node) return undefined;
  if (node.type === 'Identifier' || node.type === 'JSXIdentifier')
    return node.name;
  if (node.type === 'Literal' && typeof node.value === 'string')
    return node.value;
  return undefined;
}

/** Return the dotted JSX element name, such as `Animated.Text`. */
function jsxName(node) {
  if (!node) return undefined;
  if (node.type === 'JSXIdentifier') return node.name;
  if (node.type === 'JSXMemberExpression')
    return `${jsxName(node.object)}.${node.property.name}`;
  return undefined;
}

/** Return the plain string value of a literal or an expression-free template literal. */
function staticString(node) {
  if (!node) return undefined;
  if (node.type === 'Literal' && typeof node.value === 'string')
    return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0)
    return node.quasis[0].value.cooked;
  return undefined;
}

/** Return the leading static text of a template literal so `rgba(${a})` is still recognized. */
function templateHead(node) {
  if (node && node.type === 'TemplateLiteral')
    return node.quasis[0].value.cooked;
  return undefined;
}

/** Return the JSX attribute with the given name on an opening element. */
function findAttribute(opening, name) {
  return opening.attributes.find(
    attribute =>
      attribute.type === 'JSXAttribute' && keyName(attribute.name) === name,
  );
}

function hasSpread(opening) {
  return opening.attributes.some(
    attribute => attribute.type === 'JSXSpreadAttribute',
  );
}

/** Return the expression inside a JSX attribute value, or the string literal itself. */
function attributeExpression(attribute) {
  const value = attribute && attribute.value;
  if (!value) return undefined;
  if (value.type === 'JSXExpressionContainer') return value.expression;
  return value;
}

/** Strip TypeScript-only wrappers such as `as const`, `satisfies`, and non-null assertions. */
function unwrap(node) {
  let current = node;
  while (
    current &&
    ['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression'].includes(
      current.type,
    )
  )
    current = current.expression;
  return current;
}

/** Match `StyleSheet.create(...)` calls. */
function isStyleSheetCreate(node) {
  return (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    keyName(node.callee.object) === 'StyleSheet' &&
    keyName(node.callee.property) === 'create'
  );
}

/** Match `appColors.<token>` and return the token name. */
function appColorToken(node) {
  const value = unwrap(node);
  if (
    value &&
    value.type === 'MemberExpression' &&
    !value.computed &&
    keyName(value.object) === 'appColors'
  )
    return keyName(value.property);
  return undefined;
}

/** Return true when a JSX name is a style prop such as `style` or `contentContainerStyle`. */
function isStylePropName(name) {
  return name === 'style' || (typeof name === 'string' && /Style$/.test(name));
}

/** Return the static import source when a runtime (non type-only) import comes from it. */
function runtimeSpecifiers(node, source) {
  if (node.source.value !== source || node.importKind === 'type') return [];
  return node.specifiers.filter(
    specifier =>
      specifier.type === 'ImportSpecifier' && specifier.importKind !== 'type',
  );
}

/** Matches `require('<source>')` with a single string argument. */
function isRequireOf(node, source) {
  return (
    !!node &&
    node.type === 'CallExpression' &&
    keyName(node.callee) === 'require' &&
    node.arguments.length === 1 &&
    node.arguments[0].value === source
  );
}

module.exports = {
  appColorToken,
  attributeExpression,
  findAttribute,
  hasSpread,
  isStylePropName,
  isRequireOf,
  isStyleSheetCreate,
  jsxName,
  keyName,
  runtimeSpecifiers,
  staticString,
  templateHead,
  unwrap,
};
