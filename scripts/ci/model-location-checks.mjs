import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { isJestTestOnlyPath } from './runtime-test-paths.mjs';

// An on-device model and a cloud model must behave the same. This scan finds the
// places that read where the model runs and decide something from it, so each one
// is reviewed. Adapter packages may know their own location and are not scanned.
const scanned =
  /^(?:apps\/mobile\/src|packages\/agent-runtime\/src)\/(?!(?:.*\/)?testSupport\/).+\.tsx?$/;
const facts = new Set(['remoteProcessing', 'privacyBoundary', 'processing', 'onDevice']);
// The same fact as a value: a boundary, a destination or a tool precondition.
const places = new Set(['on-device', 'selected-context-remote', 'on-device-model']);
const flags = new Set(['remote', 'local', 'isRemote', 'isLocal']);
const checks = /^(?:isOnDevice\w*|providerProcessingLocation|localAnalysisWindow)$/;
const localIdentities = new Set([
  'APPLE_PROVIDER_ID',
  'APPLE_FOUNDATION_MODEL_SELECTION_ID',
  'appleFoundationModelsProvider',
]);
const candidate = new RegExp(
  [...facts, ...places, ...flags, 'isOnDevice', ...localIdentities, 'localAnalysisWindow'].join(
    '|',
  ),
);
const equality = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);
const logical = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

/** Whether this expression is tested, instead of only passed on as a value. */
function decides(node) {
  let child = node;
  for (let parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isPrefixUnaryExpression(parent)) return true;
    if (ts.isBinaryExpression(parent)) {
      const operator = parent.operatorToken.kind;
      if (equality.has(operator) || logical.has(operator)) return true;
      return false;
    }
    if (ts.isConditionalExpression(parent)) return parent.condition === child;
    if (ts.isIfStatement(parent) || ts.isWhileStatement(parent)) return parent.expression === child;
    if (!ts.isParenthesizedExpression(parent) && !ts.isNonNullExpression(parent)) return false;
  }
  return false;
}

/** How many times this source decides something from the location of the model. */
export function modelLocationChecks(path, source) {
  if (!candidate.test(source)) return 0;
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  // A bare `processing` is an ordinary busy flag; only the capability is a location.
  const aliases = new Set([...facts].filter((name) => name !== 'processing'));
  const reads = (node) => {
    if (ts.isStringLiteral(node))
      return (
        places.has(node.text) &&
        ((ts.isBinaryExpression(node.parent) && equality.has(node.parent.operatorToken.kind)) ||
          ts.isCaseClause(node.parent))
      );
    if (ts.isPropertyAccessExpression(node)) return facts.has(node.name.text);
    if (ts.isElementAccessExpression(node))
      return ts.isStringLiteral(node.argumentExpression) && facts.has(node.argumentExpression.text);
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.text;
      return checks.test(name ?? '');
    }
    if (ts.isIdentifier(node)) {
      if (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) return false;
      if (localIdentities.has(node.text)) {
        // Only a comparison with the local identity names a location.
        const parent = node.parent;
        return ts.isBinaryExpression(parent) && equality.has(parent.operatorToken.kind);
      }
      return aliases.has(node.text);
    }
    return false;
  };
  const contains = (node) => {
    let found = false;
    const walk = (item) => {
      if (found || ts.isFunctionLike(item) || ts.isObjectLiteralExpression(item)) return;
      if (reads(item)) found = true;
      else ts.forEachChild(item, walk);
    };
    walk(node);
    return found;
  };
  // A renamed copy of the fact is the same fact: follow it inside the file.
  const collect = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const value = node.initializer;
      const direct =
        reads(value) ||
        ((ts.isPrefixUnaryExpression(value) || ts.isBinaryExpression(value)) && contains(value));
      if (direct) aliases.add(node.name.text);
    }
    if (ts.isBindingElement(node) && node.propertyName && facts.has(node.propertyName.text))
      aliases.add(node.name.text);
    // A helper that receives the fact as a flag decides the same thing.
    if (
      ts.isParameter(node) &&
      node.type?.kind === ts.SyntaxKind.BooleanKeyword &&
      flags.has(node.name.text)
    )
      aliases.add(node.name.text);
    ts.forEachChild(node, collect);
  };
  collect(tree);
  let count = 0;
  const visit = (node) => {
    if (ts.isTypeNode(node) || ts.isImportDeclaration(node)) return;
    // Both sides of one comparison are one decision.
    const compares = ts.isBinaryExpression(node) && equality.has(node.operatorToken.kind);
    if (
      (compares && (reads(node.left) || reads(node.right))) ||
      (reads(node) && (ts.isCaseClause(node.parent) || decides(node)))
    ) {
      count += 1;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return count;
}

/** Every current file with such a decision, in path order. */
export function modelLocationInventory() {
  const paths = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }).split('\0');
  return Object.fromEntries(
    paths
      .filter((path) => scanned.test(path) && !isJestTestOnlyPath(path) && existsSync(path))
      .sort()
      .map((path) => [path, modelLocationChecks(path, readFileSync(path, 'utf8'))])
      .filter(([, count]) => count > 0),
  );
}
