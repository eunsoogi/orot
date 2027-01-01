'use strict';

const {
  findBinding,
  keyName,
  propertyKey,
  staticString,
  unwrap,
} = require('./ast');

const GLOBAL_OBJECTS = new Set(['globalThis', 'global', 'window']);

/** Options shared by the rules that name one owner: app-relative files, or folders ending in `/`. */
const allowSchema = [
  {
    type: 'object',
    properties: {
      allow: { type: 'array', items: { type: 'string' }, uniqueItems: true },
    },
    additionalProperties: false,
  },
];

/** Return true when the linted file is one of the registered owners in the rule options. */
function isAllowedFile(context) {
  const file = context.filename.replace(/\\/g, '/');
  const allow = (context.options[0] && context.options[0].allow) || [];
  return allow.some(entry =>
    entry.endsWith('/')
      ? file.includes(`/apps/mobile/${entry}`)
      : file.endsWith(`/apps/mobile/${entry}`),
  );
}

/** Return the only value a local name can have, or undefined when it may be reassigned. */
function singleInitializer(variable) {
  const definition = variable && variable.defs[0];
  if (!definition || variable.defs.length !== 1) return undefined;
  if (definition.type !== 'Variable' || !definition.node.init) return undefined;
  const written = variable.references.some(
    reference => reference.isWrite() && !reference.init,
  );
  return written ? undefined : definition.node;
}

/** Return the keys leading to a name inside a destructuring pattern such as `{ A: { b: c } }`. */
function patternPath(pattern, name) {
  if (pattern.type === 'AssignmentPattern')
    return patternPath(pattern.left, name);
  if (pattern.type === 'Identifier')
    return pattern.name === name ? [] : undefined;
  if (pattern.type !== 'ObjectPattern') return undefined;
  for (const property of pattern.properties) {
    if (property.type !== 'Property') continue;
    const rest = patternPath(property.value, name);
    if (rest) return [propertyKey(property), ...rest];
  }
  return undefined;
}

/** Return the module name of `require('x')`, `import('x')` or an awaited import. */
function loadedModule(node) {
  if (node.type === 'AwaitExpression')
    return loadedModule(unwrap(node.argument));
  if (node.type === 'ImportExpression') return staticString(node.source);
  if (node.type === 'CallExpression' && keyName(node.callee) === 'require')
    return staticString(node.arguments[0]);
  return undefined;
}

function importPath(definition) {
  const { node, parent } = definition;
  // A default or namespace import stands for the module itself.
  return node.type === 'ImportSpecifier'
    ? [parent.source.value, keyName(node.imported)]
    : [parent.source.value];
}

/**
 * Resolve an expression to where it comes from, such as `['react-native', 'AppState']` or
 * `['Intl', 'DateTimeFormat']`. Follows imports, aliases and destructuring in this file.
 * Parameters, reassigned names and values from other files stay unknown (undefined).
 */
function accessPath(node, scope, seen = new Set()) {
  let value = unwrap(node);
  if (value && value.type === 'ChainExpression')
    value = unwrap(value.expression);
  if (!value || seen.has(value)) return undefined;
  seen.add(value);
  const loaded = loadedModule(value);
  if (loaded) return [loaded];
  if (value.type === 'MemberExpression') {
    const owner = accessPath(value.object, scope, seen);
    if (!owner) return undefined;
    const name = value.computed
      ? resolvedString(value.property, scope)
      : value.property.name;
    if (!name) return undefined;
    return owner.length === 1 && GLOBAL_OBJECTS.has(owner[0])
      ? [name]
      : [...owner, name];
  }
  if (value.type !== 'Identifier') return undefined;
  const variable = findBinding(scope, value.name);
  if (!variable || variable.defs.length === 0) return [value.name];
  if (variable.defs[0].type === 'ImportBinding')
    return importPath(variable.defs[0]);
  const declaration = singleInitializer(variable);
  if (!declaration) return undefined;
  const keys = patternPath(declaration.id, value.name);
  if (!keys || keys.includes(undefined)) return undefined;
  const owner = accessPath(declaration.init, variable.scope, seen);
  return owner && [...owner, ...keys];
}

/** Follow a name to its initializer so an extracted constant is checked like an inline value. */
function resolveValue(node, scope) {
  const value = unwrap(node);
  if (!value || value.type !== 'Identifier') return value;
  const variable = findBinding(scope, value.name);
  const declaration = singleInitializer(variable);
  return declaration && declaration.id.type === 'Identifier'
    ? unwrap(declaration.init)
    : value;
}

function resolvedString(node, scope) {
  return staticString(resolveValue(node, scope));
}

function samePath(actual, expected) {
  return (
    !!actual &&
    actual.length === expected.length &&
    actual.every((part, index) => part === expected[index])
  );
}

/** Report each place that takes `target` from its owner, by member access or destructuring. */
function accessVisitors(context, target, report) {
  const check = (pattern, owner) => {
    if (pattern.type === 'AssignmentPattern') return check(pattern.left, owner);
    if (pattern.type !== 'ObjectPattern') return;
    for (const property of pattern.properties) {
      if (property.type !== 'Property') continue;
      const path = [...owner, propertyKey(property)];
      if (samePath(path, target)) report(property);
      else check(property.value, path);
    }
  };
  return {
    MemberExpression(node) {
      if (samePath(accessPath(node, context.sourceCode.getScope(node)), target))
        report(node);
    },
    VariableDeclarator(node) {
      if (node.id.type !== 'ObjectPattern' || !node.init) return;
      const owner = accessPath(node.init, context.sourceCode.getScope(node));
      if (owner) check(node.id, owner);
    },
  };
}

module.exports = {
  accessPath,
  accessVisitors,
  allowSchema,
  isAllowedFile,
  resolvedString,
  resolveValue,
  samePath,
  singleInitializer,
};
