import ts from 'typescript';
import { callName } from './modelRequestBindings';
import { modelRequestSyntax } from './modelRequestSyntax';

export type SourceLookup = (relativeImport: string) => string | undefined;
type Request = ts.ObjectLiteralExpression;

export function modelRequestFactory(
  source: ts.SourceFile,
  lookup?: SourceLookup,
) {
  const syntax = modelRequestSyntax();
  const { field, localValue, returnedValue } = syntax;
  function requestObject(value: ts.Expression | undefined) {
    const request = localValue(value);
    return request && ts.isObjectLiteralExpression(request)
      ? request
      : undefined;
  }

  /** A feature can create a request in its own function or import a request
   * builder. Some selectors return the request alongside a result parser. */
  function requestPayload(value: ts.Expression | undefined) {
    const object = requestObject(value);
    return object && (requestObject(field(object, 'payload')) ?? object);
  }

  function localFactory(
    moduleFile: ts.SourceFile,
    name: string,
    call: ts.CallExpression,
  ) {
    for (const item of moduleFile.statements) {
      if (ts.isFunctionDeclaration(item) && item.name?.text === name)
        return requestPayload(returnedValue(item, call));
      if (!ts.isVariableStatement(item)) continue;
      for (const entry of item.declarationList.declarations) {
        if (!ts.isIdentifier(entry.name) || entry.name.text !== name) continue;
        const fn = localValue(entry.initializer);
        if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)))
          return requestPayload(returnedValue(fn, call));
      }
    }
    return;
  }

  function importedFactory(call: ts.CallExpression, read: SourceLookup) {
    const name = callName(call);
    for (const item of source.statements) {
      if (
        !ts.isImportDeclaration(item) ||
        !ts.isStringLiteral(item.moduleSpecifier)
      )
        continue;
      const specifier = item.moduleSpecifier.text;
      const imports = item.importClause?.namedBindings;
      if (!specifier.startsWith('.') || !imports || !ts.isNamedImports(imports))
        continue;
      const target = imports.elements.find(
        element => element.name.text === name,
      );
      if (!target) continue;
      const code = read(specifier);
      if (!code) return;
      const file = ts.createSourceFile(
        specifier + '.ts',
        code,
        ts.ScriptTarget.Latest,
        true,
      );
      return localFactory(file, target.propertyName?.text ?? name, call);
    }
    return;
  }

  function featureRequest(
    expression: ts.Expression | undefined,
  ): Request | undefined {
    const input = localValue(expression);
    if (!input || !ts.isCallExpression(input)) return requestPayload(input);
    // The budget adapter copies the approved request and sets an output limit.
    if (callName(input) === 'dailyAnalysisRequest')
      return featureRequest(input.arguments[0]);
    return lookup && importedFactory(input, lookup);
  }

  /** The prepared recording title crosses an approval boundary as a parameter,
   * so its two dispatch branches share one typed request built in the module. */
  function preparedRequests() {
    const requests = [];
    for (const item of source.statements) {
      if (
        !ts.isFunctionDeclaration(item) ||
        item.type?.getText() !== 'LanguageModelRequest'
      )
        continue;
      const built = requestPayload(returnedValue(item));
      if (built) requests.push(built);
    }
    return requests;
  }

  return { ...syntax, featureRequest, preparedRequests };
}
