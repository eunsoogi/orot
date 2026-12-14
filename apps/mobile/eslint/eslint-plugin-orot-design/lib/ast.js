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

/**
 * Strip wrappers that keep the inner value: `as const`, `<number>x`, `satisfies`, non-null
 * assertions, and the last expression of a sequence such as `(0, 16)`.
 */
function unwrap(node) {
  let current = node;
  while (current) {
    if (
      [
        'TSAsExpression',
        'TSTypeAssertion',
        'TSSatisfiesExpression',
        'TSNonNullExpression',
      ].includes(current.type)
    )
      current = current.expression;
    else if (current.type === 'SequenceExpression')
      current = current.expressions[current.expressions.length - 1];
    else break;
  }
  return current;
}

/** Return the static name of an object key: `a`, `'a'`, `['a']`, or `` [`a`] ``, but not `[a]`. */
function propertyKey(node) {
  return node.computed ? staticString(node.key) : keyName(node.key);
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

/** Tracks names bound to a whole module and reports its runtime members.
 * Covers `import { X as Y }`, `import * as M` / `const M = require()` with `<M.X>`,
 * `const { X } = require()` and `require().X`. Type-only imports are ignored. */
function moduleMemberVisitors(source, names, report) {
  const namespaces = new Set();
  const member = (owner, property) =>
    namespaces.has(owner) && names.has(property);
  return {
    ImportDeclaration(node) {
      if (node.source.value !== source || node.importKind === 'type') return;
      for (const specifier of node.specifiers)
        if (specifier.type !== 'ImportSpecifier')
          namespaces.add(specifier.local.name);
      for (const specifier of runtimeSpecifiers(node, source))
        if (names.has(keyName(specifier.imported))) report(specifier);
    },
    VariableDeclarator(node) {
      if (!isRequireOf(node.init, source)) return;
      if (node.id.type === 'Identifier') namespaces.add(node.id.name);
      if (node.id.type !== 'ObjectPattern') return;
      for (const property of node.id.properties)
        if (property.type === 'Property' && names.has(keyName(property.key)))
          report(property);
    },
    MemberExpression(node) {
      const object = node.object;
      const property = keyName(node.property);
      if (isRequireOf(object, source) && names.has(property)) report(node);
      else if (object.type === 'Identifier' && member(object.name, property))
        report(node);
    },
    JSXMemberExpression(node) {
      // Closing tags repeat the name; report the opening element once.
      if (
        node.parent.type === 'JSXOpeningElement' &&
        node.object.type === 'JSXIdentifier' &&
        member(node.object.name, node.property.name)
      )
        report(node);
    },
  };
}

// Resolve a name through the ESLint scopes so local shadows don't inherit module or global policy.
function findBinding(scope, name) {
  for (let current = scope; current; current = current.upper) {
    const variable = current.set.get(name);
    if (variable) return variable;
  }
  return undefined;
}

module.exports = {
  appColorToken,
  attributeExpression,
  findAttribute,
  findBinding,
  hasSpread,
  isStylePropName,
  isRequireOf,
  isStyleSheetCreate,
  jsxName,
  keyName,
  propertyKey,
  moduleMemberVisitors,
  runtimeSpecifiers,
  staticString,
  templateHead,
  unwrap,
};
