import * as ts from 'typescript';

/** What one source file does that can put a button at the top of a screen. */
export type TopActionScan = {
  readonly path: string;
  /** Last path part of every module it loads as a value, in any way. */
  readonly loads: readonly string[];
  /** JSX elements that take a press, whatever component they are. */
  readonly buttons: number;
  /** Styles placed over the content from the top: absolute, and not from the
   * bottom alone. */
  readonly overlays: readonly string[];
  /** Styles that keep something at the top over the whole width. */
  readonly pinned: readonly string[];
  /** Names it reads from another object, such as the styles of a module. */
  readonly uses: ReadonlySet<string>;
  /** Native views it registers. */
  readonly natives: readonly string[];
};

const press =
  /^on(?:Long)?Press(?:In|Out)?$|^onTouch(?:Start|End)$|^onResponder|^onAccessibilityTap$|^onGlassIconPress$|^navigationAction$/;
const registers = /^(?:requireNativeComponent|codegenNativeComponent)$/;
const base = (specifier: string) => specifier.split('/').at(-1)!;

/** Reads the syntax only, so a screen cannot hide a button behind `require`, a
 * lazy import, another component or a style in a file of its own. */
export function scanTopActions(path: string, text: string): TopActionScan {
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const loads = new Set<string>();
  const overlays: string[] = [];
  const pinned: string[] = [];
  const natives: string[] = [];
  const uses = new Set<string>();
  let buttons = 0;
  const nameOf = (node: ts.Node) => {
    const parent = node.parent;
    return ts.isPropertyAssignment(parent) || ts.isVariableDeclaration(parent)
      ? parent.name.getText(source)
      : 'inline';
  };
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) &&
        node.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword) ||
      (ts.isExportDeclaration(node) && !node.isTypeOnly)
    ) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
        loads.add(base(node.moduleSpecifier.text));
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const [first] = node.arguments;
      const literal = first && ts.isStringLiteralLike(first) ? first.text : '?';
      if (
        callee.kind === ts.SyntaxKind.ImportKeyword ||
        callee.getText(source) === 'require'
      )
        loads.add(base(literal));
      const called = ts.isPropertyAccessExpression(callee)
        ? callee.name.text
        : callee.getText(source);
      if (registers.test(called)) natives.push(literal);
    } else if (
      ts.isJsxOpeningElement(node) ||
      ts.isJsxSelfClosingElement(node)
    ) {
      const names = node.attributes.properties.map(attribute =>
        ts.isJsxAttribute(attribute)
          ? attribute.name.getText(source)
          : 'spread',
      );
      if (names.some(name => press.test(name))) buttons += 1;
    } else if (ts.isObjectLiteralExpression(node)) {
      const values = new Map(
        node.properties.map(property => [
          property.name?.getText(source) ?? 'spread',
          ts.isPropertyAssignment(property)
            ? property.initializer.getText(source)
            : '',
        ]),
      );
      if (
        values.get('position')?.includes('absolute') &&
        (values.has('top') || values.has('inset') || !values.has('bottom'))
      )
        overlays.push(nameOf(node));
      const has = (...names: string[]) => names.some(name => values.has(name));
      if (
        values.get('position')?.includes('absolute') &&
        has('top') &&
        has('left', 'start') &&
        has('right', 'end') &&
        !has('bottom')
      )
        pinned.push(nameOf(node));
    }
    if (ts.isPropertyAccessExpression(node)) uses.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { path, loads: [...loads], buttons, overlays, pinned, uses, natives };
}

/** Styles over the content of every file that has a button, its own and those it
 * reads from a style module. */
export function buttonsOverContent(files: readonly TopActionScan[]) {
  const modules = new Map(
    files.map(file => [base(file.path).replace(/\.tsx?$/, ''), file]),
  );
  return Object.fromEntries(
    files
      .filter(file => file.buttons > 0)
      .map(file => {
        const shared = file.loads.flatMap(name => {
          const styles = modules.get(name);
          return styles && styles.buttons === 0
            ? styles.overlays.filter(style => file.uses.has(style))
            : [];
        });
        return [file.path, [...file.overlays, ...shared].sort()] as const;
      })
      .filter(([, styles]) => styles.length > 0),
  );
}
