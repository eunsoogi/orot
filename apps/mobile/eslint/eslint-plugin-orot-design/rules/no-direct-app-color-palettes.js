'use strict';

const {
  findBinding,
  isRequireOf,
  keyName,
  propertyKey,
  staticString,
  unwrap,
} = require('../lib/ast');

const PALETTES = 'appColorPalettes';
// `export * from '../layout/appColors'` re-exports the palettes with everything else.
const APP_COLORS_MODULE = /(?:^|\/)appColors(?:\.tsx?)?$/;

function memberName(node) {
  return node.computed ? staticString(node.property) : keyName(node.property);
}

function requiresAppColors(node, scope) {
  return (
    node?.type === 'CallExpression' &&
    typeof node.arguments[0]?.value === 'string' &&
    APP_COLORS_MODULE.test(node.arguments[0].value) &&
    isRequireOf(node, node.arguments[0].value) &&
    !findBinding(scope, 'require')?.defs.length
  );
}

/** Check the binding, not the spelling: resolved color objects and shadowed locals remain usable. */
function isAppColorsNamespace(input, scope) {
  const node = unwrap(input);
  if (requiresAppColors(node, scope)) return true;
  if (node?.type !== 'Identifier') return false;
  const binding = findBinding(scope, node.name);
  return binding?.defs.some(def => {
    if (def.type === 'ImportBinding')
      return (
        def.node.type === 'ImportNamespaceSpecifier' &&
        def.parent.importKind !== 'type' &&
        APP_COLORS_MODULE.test(def.parent.source.value)
      );
    return (
      def.type === 'Variable' &&
      def.node.id.type === 'Identifier' &&
      def.parent.kind === 'const' &&
      requiresAppColors(unwrap(def.node.init), binding.scope ?? scope)
    );
  });
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require appColors or the resolveAppColors API instead of raw palettes',
    },
    schema: [],
    messages: {
      direct:
        'appColorPalettes를 직접 import하거나 참조할 수 없습니다. 일반 스타일에는 appColors를, SVG·Animated·Chart 등 hex 문자열이 필요한 곳에는 apps/mobile/src/layout/appColors.ts의 useResolvedAppColors() 또는 resolveAppColors()와 ResolvedAppColors 타입을 사용하세요.',
    },
  },
  create(context) {
    return {
      ImportSpecifier(node) {
        if (keyName(node.imported) === PALETTES)
          context.report({ node, messageId: 'direct' });
      },
      MemberExpression(node) {
        const name = memberName(node);
        // Static safe exports are fine. A dynamic namespace key can select the private palette.
        if (
          name === PALETTES ||
          (node.computed &&
            name === undefined &&
            isAppColorsNamespace(
              node.object,
              context.sourceCode.getScope(node),
            ))
        )
          context.report({ node, messageId: 'direct' });
      },
      CallExpression(node) {
        const callee = unwrap(node.callee);
        const scope = context.sourceCode.getScope(node);
        // Enumerating the namespace exposes every value, including the private palette.
        if (
          callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' &&
          callee.object.name === 'Object' &&
          memberName(callee) === 'values' &&
          !findBinding(scope, 'Object')?.defs.length &&
          isAppColorsNamespace(node.arguments[0], scope)
        )
          context.report({ node, messageId: 'direct' });
      },
      // `export { appColorPalettes } from '../layout/appColors'`
      ExportSpecifier(node) {
        if (keyName(node.local) === PALETTES)
          context.report({ node, messageId: 'direct' });
      },
      ExportAllDeclaration(node) {
        if (APP_COLORS_MODULE.test(String(node.source.value)))
          context.report({ node, messageId: 'direct' });
      },
      // `typeof C.appColorPalettes` and `import('../layout/appColors').appColorPalettes`
      TSQualifiedName(node) {
        if (keyName(node.right) === PALETTES)
          context.report({ node, messageId: 'direct' });
      },
      TSImportType(node) {
        if (node.qualifier && keyName(node.qualifier) === PALETTES)
          context.report({ node, messageId: 'direct' });
      },
      Property(node) {
        // `const { appColorPalettes } = require(...)` and `` const { [`appColorPalettes`]: p } = C ``
        if (
          node.parent.type === 'ObjectPattern' &&
          propertyKey(node) === PALETTES
        )
          context.report({ node, messageId: 'direct' });
      },
    };
  },
};
