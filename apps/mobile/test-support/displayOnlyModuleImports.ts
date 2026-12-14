import ts from 'typescript';

type RuntimeModuleImports = { specifiers: string[]; computed: boolean };

function withoutParens(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  return node;
}

function scanSyntax(code: string, name: string): RuntimeModuleImports {
  const source = ts.createSourceFile(name, code, ts.ScriptTarget.ES2022);
  const result: RuntimeModuleImports = { specifiers: [], computed: false };
  const add = (node: ts.Node | undefined) => {
    if (
      node &&
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ) {
      if (node.text.startsWith('./') || node.text.startsWith('../'))
        result.specifiers.push(node.text);
    } else {
      result.computed = true;
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
      add(node.moduleSpecifier);
    } else if (
      ts.isExportDeclaration(node) &&
      !node.isTypeOnly &&
      node.moduleSpecifier
    ) {
      add(node.moduleSpecifier);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      !node.isTypeOnly &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      add(node.moduleReference.expression);
    } else if (ts.isCallExpression(node)) {
      const callee = withoutParens(node.expression);
      if (
        callee.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(callee) && callee.text === 'require') ||
        (ts.isPropertyAccessExpression(callee) &&
          callee.name.text === 'require')
      ) {
        const specifier = node.arguments[0];
        add(specifier && withoutParens(specifier));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return result;
}

/** Runtime-edge superset; implicit type-only value imports may overreport. */
export function scanPossibleModuleImports(code: string, name: string) {
  return scanSyntax(code, name);
}

/** Confirm candidates against the same TypeScript elision as the old guard. */
export function scanRuntimeModuleImports(code: string, name: string) {
  const { outputText } = ts.transpileModule(code, {
    fileName: name,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  return scanSyntax(outputText, 'runtime.js');
}
