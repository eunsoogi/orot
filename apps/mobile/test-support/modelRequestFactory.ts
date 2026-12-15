import ts from 'typescript';
import { callName, field, localValue } from './modelRequestSyntax';

export type SourceLookup = (relativeImport: string) => string | undefined;
type Request = ts.ObjectLiteralExpression;

export function requestObject(value: ts.Expression | undefined) {
  const request = localValue(value);
  return request && ts.isObjectLiteralExpression(request) ? request : undefined;
}

/** A feature can create a request in its own function or import a request
 * builder. Some selectors return the request alongside a result parser. */
function producedRequest(fn: ts.FunctionDeclaration): Request | undefined {
  const result = fn.body?.statements.find(ts.isReturnStatement);
  const object = requestObject(result?.expression);
  if (!object) return;
  const payload = requestObject(field(object, 'payload')) ?? object;
  if (field(payload, 'messages') || field(payload, 'prompt')) return payload;
  return;
}

function localFactory(source: ts.SourceFile, name: string) {
  for (const item of source.statements) {
    if (ts.isFunctionDeclaration(item) && item.name?.text === name)
      return producedRequest(item);
  }
  return;
}

function importedFactory(
  source: ts.SourceFile,
  name: string,
  lookup: SourceLookup,
) {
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
    const target = imports.elements.find(element => element.name.text === name);
    if (!target) continue;
    const code = lookup(specifier);
    if (!code) return;
    const file = ts.createSourceFile(
      specifier + '.ts',
      code,
      ts.ScriptTarget.Latest,
      true,
    );
    return localFactory(file, target.propertyName?.text ?? name);
  }
  return;
}

export function featureRequest(
  source: ts.SourceFile,
  expression: ts.Expression | undefined,
  lookup?: SourceLookup,
): Request | undefined {
  const input = localValue(expression);
  if (!input || !ts.isCallExpression(input)) return requestObject(input);
  // The budget adapter copies the approved request and sets an output limit.
  if (callName(input) === 'dailyAnalysisRequest')
    return featureRequest(source, input.arguments[0], lookup);
  const built =
    localFactory(source, callName(input)) ??
    (lookup && importedFactory(source, callName(input), lookup));
  return built;
}

/** The prepared recording title crosses an approval boundary as a parameter,
 * so its two dispatch branches share one typed request built in the module. */
export function preparedRequests(source: ts.SourceFile) {
  const requests = [];
  for (const item of source.statements) {
    if (
      !ts.isFunctionDeclaration(item) ||
      item.type?.getText() !== 'LanguageModelRequest'
    )
      continue;
    const built = producedRequest(item);
    if (built) requests.push(built);
  }
  return requests;
}
