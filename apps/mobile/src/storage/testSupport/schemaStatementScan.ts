import type * as types from '@typescript/native/ast';
import {
  ast as ts,
  withNativeSource,
  type NativeCompiler,
} from '../../../test-support/nativeTypeScript';

/** One `CREATE` statement found in source. `parts` is its text with every value
 * that the file does not spell out left as a gap between two parts. */
export type SchemaStatement = {
  readonly type: string;
  /** Set when the file spells the whole name out. */
  readonly name?: string;
  readonly parts: readonly string[];
};
export type InstalledObject = {
  readonly type: string;
  readonly name: string;
  readonly sql: string;
};

const GAP = '\u0000';
const creation =
  /\bCREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX|TRIGGER|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:main\.)?/giu;

/** SQLite keeps the statement as written, without these optional words. */
const normalized = (sql: string) =>
  sql
    .replace(creation, header =>
      header.replace(/IF\s+NOT\s+EXISTS|main\./giu, ''),
    )
    .replace(/[\s"`;]/gu, '')
    .toLowerCase();

/** Text of a string expression. Constants of the same file are filled in. */
function text(
  node: types.Expression,
  constants: ReadonlyMap<string, types.Expression>,
  depth = 0,
): string {
  const read = (item: types.Expression) => text(item, constants, depth);
  if (ts.isStringLiteralLikeNode(node)) return node.text;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node))
    return read(node.expression);
  if (ts.isTemplateExpression(node))
    return (
      node.head.text +
      node.templateSpans
        .map(span => read(span.expression) + span.literal.text)
        .join('')
    );
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  )
    return read(node.left) + read(node.right);
  const value = ts.isIdentifier(node) && constants.get(node.text);
  return value && depth < 4 ? text(value, constants, depth + 1) : GAP;
}

const isText = (node: types.Node): node is types.Expression =>
  ts.isStringLiteralLikeNode(node) ||
  ts.isTemplateExpression(node) ||
  (ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken);

/** Every statement in this file that creates an object in the main schema.
 * TEMP objects belong to the connection and never change its version. */
export function schemaStatements(
  compiler: NativeCompiler,
  path: string,
  source: string,
) {
  if (!/\bCREATE\b/iu.test(source)) return [];
  return withNativeSource(compiler, path, source, scanSchema);
}

function scanSchema(tree: types.SourceFile) {
  const constants = new Map<string, types.Expression>();
  for (const statement of tree.statements)
    if (
      ts.isVariableStatement(statement) &&
      statement.declarationList.getText(tree).startsWith('const ')
    )
      for (const { name, initializer } of statement.declarationList
        .declarations)
        if (ts.isIdentifier(name) && initializer && isText(initializer))
          constants.set(name.text, initializer);
  const found: SchemaStatement[] = [];
  const visit = (node: types.Node): void => {
    if (!isText(node)) {
      node.forEachChild(visit);
      return;
    }
    const sql = text(node, constants);
    const starts = [...sql.matchAll(creation)];
    starts.forEach((start, index) => {
      const statement = sql.slice(start.index, starts[index + 1]?.index);
      // A bare keyword, as in a replacement text, names nothing to create.
      if (statement.length === start[0].length) return;
      if (/\btemp\./iu.test(statement.slice(0, start[0].length + 5))) return;
      const name = /^[^\s(;]+/u.exec(statement.slice(start[0].length))?.[0];
      found.push({
        type: start[1]!.toLowerCase(),
        ...(name && !name.includes(GAP)
          ? { name: name.replace(/["`]/gu, '').toLowerCase() }
          : {}),
        parts: normalized(statement).split(GAP),
      });
    });
    // A nested expression can hold its own statement, such as a mapped list.
    node.forEachChild(function nested(child) {
      if (ts.isFunctionLike(child)) visit(child);
      else child.forEachChild(nested);
    });
  };
  visit(tree);
  return found;
}

/** A statement that names nothing by itself, such as `CREATE TABLE ${sql}`,
 * matches any object, so it has to be reviewed by hand. */
export const isIdentifiable = ({ name, parts }: SchemaStatement) =>
  name !== undefined ||
  parts
    .join('')
    .replace(/^create(?:unique)?(?:table|index|trigger|view)/u, '')
    .replace(/[^a-z_]/gu, '').length >= 12;

/** Whether startup installed the object that this statement creates. */
export function installedBy(
  installed: readonly InstalledObject[],
  { type, name, parts }: SchemaStatement,
) {
  if (name !== undefined)
    return installed.some(item => item.type === type && item.name === name);
  const first = parts[0]!;
  const last = parts.at(-1)!;
  return installed.some(({ type: kind, sql }) => {
    if (kind !== type || !sql.startsWith(first)) return false;
    let at = first.length;
    for (const part of parts.slice(1, -1)) {
      const next = sql.indexOf(part, at);
      if (next < 0) return false;
      at = next + part.length;
    }
    return sql.length - last.length >= at && sql.endsWith(last);
  });
}

export const installedObjects = (
  rows: readonly Record<string, unknown>[],
): InstalledObject[] =>
  rows.map(row => ({
    type: String(row.type),
    name: String(row.name).toLowerCase(),
    sql: normalized(String(row.sql)),
  }));
