'use strict';

const { keyName, propertyKey } = require('../lib/ast');

const PALETTES = 'appColorPalettes';
// `export * from '../layout/appColors'` re-exports the palettes with everything else.
const APP_COLORS_MODULE = /(?:^|\/)appColors(?:\.tsx?)?$/;

/** `x.appColorPalettes` or `x['appColorPalettes']`, but not `x[appColorPalettes]`. */
function isPaletteMember(node) {
  if (node.computed)
    return node.property.type === 'Literal'
      ? node.property.value === PALETTES
      : node.property.type === 'TemplateLiteral' &&
          node.property.expressions.length === 0 &&
          node.property.quasis[0].value.cooked === PALETTES;
  return keyName(node.property) === PALETTES;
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
        if (isPaletteMember(node))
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
