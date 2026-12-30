import { createRequire } from 'node:module';
import { readElements } from './user-feature-controls.mjs';

// Reads from the syntax of the app which test identifiers it can give to a control, and which
// component opens each sheet. An identifier is a form: a list of texts and holes. The hole DATA
// stands for a value such as a record key, and GIVEN for an identifier that another component gives.

export const DATA = null;
export const GIVEN = true;
/** The result of a call that cannot be read here. */
const UNREAD = false;
const IDENTIFIER = /testID/i;
const SHEETS = new Set(['Modal', 'NavigationModal']);
const MAX_DEPTH = 8;
const MAX_FORMS = 12;
const WORDS = /^[\w:./-]+$/;

const textOf = (form) => form.filter((part) => typeof part === 'string').join('');
const isPlain = (form) => form.length === 1 && form[0] === DATA;
const isNamed = (form) => form.includes(GIVEN) || (textOf(form).match(/[a-z]/gi)?.length ?? 0) > 2;

/** Join the texts that touch, so that equal forms are written alike. */
function join(...forms) {
  const parts = [];
  for (const part of forms.flat())
    if (typeof part === 'string' && typeof parts.at(-1) === 'string')
      parts.push(parts.pop() + part);
    else if (part !== '' && !(part === DATA && parts.at(-1) === DATA)) parts.push(part);
  return parts;
}
/** Combine the forms of parts that follow each other. A part with many forms is only a value. */
const joinAll = (lists) =>
  lists
    .map((list) => (list.length > MAX_FORMS ? [[DATA]] : list))
    .reduce((heads, list) => heads.flatMap((head) => list.map((form) => join(head, form))), [[]]);

/**
 * Read source files, given as `{ path, text }`. The result has the `forms` of the identifiers, the
 * `names` that are written anywhere in the code, the `sheets`, the `elements`, and the expressions
 * that are `unreadable`. The latter must fail a check, or their controls would be missing without a word.
 */
export function readAppSource(files, { strict = false, handed = [] } = {}) {
  // The job that checks a test run has no installed dependencies and never gets here.
  const ts = createRequire(import.meta.url)('typescript');
  const { SyntaxKind } = ts;
  const parsed = files.map(({ path, text }) =>
    ts.createSourceFile(path, text, 99, true, path.endsWith('x') ? 4 : 3),
  );
  const shared = new Map();
  for (const file of parsed)
    for (const node of file.statements)
      for (const item of ts.isVariableStatement(node) ? node.declarationList.declarations : [node])
        if (item.name && (ts.isVariableDeclaration(item) || ts.isFunctionDeclaration(item)))
          shared.set(item.name.text, item);

  /** What a name stands for: a constant or function of an enclosing block or of any module. */
  const declarationOf = (name, from) => {
    for (let node = from.parent; node; node = node.parent) {
      if (node.parameters?.some(({ name: own }) => namesIn(own).includes(name))) return null;
      const found = (node.statements ?? [])
        .flatMap((item) =>
          ts.isVariableStatement(item) ? item.declarationList.declarations : item,
        )
        .find((item) => item.name && namesIn(item.name).includes(name));
      if (found) return found;
    }
    return shared.get(name) ?? null;
  };
  const namesIn = (name) =>
    ts.isIdentifier(name)
      ? [name.text]
      : (name.elements ?? []).flatMap((item) => (item.name ? namesIn(item.name) : []));
  const valueOf = (item, scope) => {
    if (!item) return null;
    if (ts.isVariableDeclaration(item) && ts.isIdentifier(item.name) && item.initializer)
      return formsOf(item.initializer, scope);
    return ts.isFunctionDeclaration(item) ? returned(item, scope) : null;
  };
  /** The forms of everything that a function returns. */
  const returned = (node, scope) => {
    if (node.body && !ts.isBlock(node.body)) return formsOf(node.body, scope);
    const found = [];
    const walk = (item) => {
      if (ts.isReturnStatement(item) && item.expression)
        found.push(...formsOf(item.expression, scope));
      else if (!ts.isFunctionLike(item)) ts.forEachChild(item, walk);
    };
    if (node.body) walk(node.body);
    return found;
  };
  const called = (node, scope) => {
    const item = ts.isIdentifier(node.expression) && declarationOf(node.expression.text, node);
    const run = item && ts.isVariableDeclaration(item) ? item.initializer : item;
    if (!run || !ts.isFunctionLike(run)) return null;
    const values = new Map(
      run.parameters.map(({ name }, at) => [
        name.getText(),
        node.arguments[at] ? formsOf(node.arguments[at], scope) : [[DATA]],
      ]),
    );
    return returned(run, { values, depth: scope.depth + 1 });
  };

  /** Every form that an expression can have. A value that is not read becomes a hole. */
  const formsOf = (node, scope) => {
    const next = { ...scope, depth: scope.depth + 1 };
    const go = (item) => formsOf(item, next);
    if (scope.depth > MAX_DEPTH) return [[DATA]];
    if (ts.isStringLiteralLike(node)) return [join([node.text])];
    if (ts.isTemplateExpression(node))
      return joinAll([
        [join([node.head.text])],
        ...node.templateSpans.flatMap(({ expression, literal }) => [
          go(expression),
          [[literal.text]],
        ]),
      ]);
    if (ts.isConditionalExpression(node)) return [...go(node.whenTrue), ...go(node.whenFalse)];
    if (ts.isBinaryExpression(node)) {
      const { left, right, operatorToken } = node;
      if (operatorToken.kind === SyntaxKind.PlusToken) return joinAll([go(left), go(right)]);
      if (operatorToken.kind === SyntaxKind.AmpersandAmpersandToken) return go(right);
      if ([SyntaxKind.BarBarToken, SyntaxKind.QuestionQuestionToken].includes(operatorToken.kind))
        return [...go(left), ...go(right)];
    }
    if (ts.isObjectLiteralExpression(node))
      return node.properties.flatMap((item) => (item.initializer ? go(item.initializer) : []));
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return returned(node, next);
    if (node.kind === SyntaxKind.NullKeyword || node.getText() === 'undefined') return [];
    if (node.expression && !ts.isCallExpression(node) && !ts.isPropertyAccessExpression(node))
      if (!ts.isElementAccessExpression(node)) return go(node.expression);
    if (ts.isIdentifier(node)) {
      const value = scope.values.get(node.text) ?? valueOf(declarationOf(node.text, node), next);
      if (value) return value;
    }
    if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const value = valueOf(declarationOf(node.expression.text, node), next);
      if (value) return value;
    }
    const value = ts.isCallExpression(node) ? called(node, next) : null;
    if (value) return value;
    if (!ts.isCallExpression(node)) return [[IDENTIFIER.test(node.getText()) ? GIVEN : DATA]];
    const [first] = node.arguments;
    if (/\.map$/.test(node.expression.getText()) && first) return go(first);
    return [[IDENTIFIER.test(node.expression.getText()) ? GIVEN : UNREAD]];
  };

  const forms = new Map();
  const names = new Set();
  const sheets = new Set();
  const unreadable = new Set();
  const keep = (form) => forms.set(JSON.stringify(form), form);
  const scope = { values: new Map(), depth: 0 };
  // Properties such as `id` whose value a component uses as its identifier.
  const passed = new Set(handed);
  let handsOn = false;
  const contentOf = (value) => (ts.isJsxExpression(value) ? value.expression : value);
  const readIdentifier = (value, path) => {
    const node = contentOf(value);
    for (const form of formsOf(node, scope)) {
      const isKnown = isNamed(form) || (form.length > 0 && textOf(form) === form[0]);
      if (isKnown) keep(form);
      else if (strict) handsOn = true;
      if (isPlain(form)) passed.add(/\w*$/.exec(node.getText())[0]);
      else if (!isKnown && !strict && form.length)
        unreadable.add(`${node.getText().replace(/\s+/g, ' ')} in ${path}`);
    }
  };
  for (const file of parsed) {
    const aliases = new Map();
    const written = [];
    handsOn = !strict;
    const walk = (node) => {
      const name = node.name?.text ?? '';
      if (ts.isStringLiteralLike(node) && WORDS.test(node.text)) written.push(node.text);
      if (
        ts.isJsxAttribute(node) ||
        ts.isPropertyAssignment(node) ||
        ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node)
      ) {
        if (IDENTIFIER.test(name) && node.initializer)
          readIdentifier(node.initializer, file.fileName);
      } else if (ts.isShorthandPropertyAssignment(node) && IDENTIFIER.test(name))
        readIdentifier(node.name, file.fileName);
      else if (ts.isImportSpecifier(node) && SHEETS.has((node.propertyName ?? node.name).text))
        aliases.set(name, node);
      if (ts.isIdentifier(node) && aliases.has(node.text)) readSheet(node, file.fileName);
      ts.forEachChild(node, walk);
    };
    walk(file);
    // A single word is also ordinary text of the app, so it must be written as an identifier there.
    if (handsOn) for (const word of written) if (strict || /\W/.test(word)) names.add(word);
  }
  const readPassed = (node) => {
    const isGiven = ts.isJsxAttribute(node) || ts.isPropertyAssignment(node);
    if (
      isGiven &&
      node.initializer &&
      passed.has(node.name.text) &&
      !IDENTIFIER.test(node.name.text)
    )
      for (const form of formsOf(contentOf(node.initializer), scope))
        if (
          typeof form[0] === 'string' &&
          (strict || (form.length > 1 && /\w[-_.:]$/.test(form[0])))
        )
          keep(form);
    ts.forEachChild(node, readPassed);
  };
  parsed.forEach(readPassed);
  /** Name the component that opens a sheet, as React and so the recorder does. */
  function readSheet(node, path) {
    const { parent } = node;
    if (
      ts.isImportSpecifier(parent) ||
      ts.isJsxClosingElement(parent) ||
      ts.isTypeQueryNode(parent)
    )
      return;
    let owner = node;
    const isComponent = () => /^[A-Z]/.test(nameOf(owner));
    while (owner && !(ts.isFunctionLike(owner) && isComponent())) owner = owner.parent;
    if (!owner || !(ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent)))
      unreadable.add(`the use of ${node.text} in ${path}`);
    else if (!SHEETS.has(nameOf(owner))) sheets.add(nameOf(owner));
  }
  function nameOf(node) {
    if (node.name) return node.name.getText();
    let { parent } = node;
    // memo and forwardRef wrap the function of the component.
    while (parent && ts.isCallExpression(parent)) parent = parent.parent;
    return parent && ts.isVariableDeclaration(parent) ? parent.name.getText() : '';
  }
  return {
    forms: [...forms.values()].map((form) => form.map((part) => part || DATA)),
    names: [...names],
    sheets: [...sheets],
    handed: [...passed],
    unreadable: [...unreadable],
    elements: readElements(ts, parsed),
  };
}
