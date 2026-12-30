import assert from 'node:assert/strict';
import test from 'node:test';
import { areaOf, countCodeLines, measure } from '../code-size.mjs';

test('blank lines and comments do not count in any language', () => {
  const script =
    '// a\n\nconst a = 1; // b\n/* c\n d\n*/\nconst b = <a>\n{/* e */}\n</a>;\n  /* f */ call();\n';
  assert.equal(countCodeLines(script, 'a.tsx'), 4);
  assert.equal(countCodeLines('# a\n\nrun: b # c\n', 'a.yml'), 1);
  assert.equal(countCodeLines('<!-- a\nb -->\n<c/>\n', 'a.plist'), 1);
  assert.equal(countCodeLines('# Heading\n\nText\n', 'a.md'), 2);
  assert.equal(countCodeLines('{\n  "a": "// b"\n}\n', 'a.json'), 3);
});

test('a comment mark inside a text or sample hides nothing after it', () => {
  const after = 'one();\ntwo();\n';
  assert.equal(countCodeLines(`const a = \`\n/*\`;\n${after}`, 'a.ts'), 4);
  assert.equal(countCodeLines(`const a = /[/*]/;\nconst b = '/*';\n${after}`, 'a.mjs'), 4);
  assert.equal(countCodeLines(`let a = "/*"\nlet b = """\n/*\n"""\n${after}`, 'a.swift'), 6);
  assert.equal(countCodeLines(`\`\`\`html\n<!-- a\n\`\`\`\n${after}`, 'a.md'), 5);
  // A mark that is never closed is no comment either.
  assert.equal(countCodeLines(`Text\n<!-- a\n${after}`, 'a.md'), 4);
  // A comment that starts behind code leaves only the code.
  for (const path of ['a.ts', 'a.swift'])
    assert.equal(countCodeLines('const x = 1; /* a\nb\n*/\n', path), 1, path);
});

test('a comment mark in a raw text or a nested sample hides nothing after it', () => {
  const after = 'one();\ntwo();\n';
  const total = (path, before, end) => countCodeLines(`${before}\n${after}${end}\n`, path);
  for (const [count, before, end] of [
    [4, 'let a = #"\\"# + #"/*"#', 'let b = #"*/\\"#'],
    [7, 'let a = #"""\n"""\n/*\n"""#', 'let b = "*/"'],
    [4, 'let a = ##"x"#/*"##', 'let b = "*/"'],
    [4, 'let a = #/"/*/#', 'let b = "*/"'],
    // A text inside the code inside a text.
    [4, 'let a = "\\(f("/*", (1)))"', 'let b = "*/"'],
    [4, 'let a = #"\\#(f("/*"))"#', 'let b = "*/"'],
    // A quotation mark in a comment or a character opens no text.
    [3, '// it\'s """\nchar a = \'"\'; /* b\n*/', '// c'],
  ])
    assert.equal(total('a.swift', before, end), count, before);
  const fence = '```';
  for (const [count, before, end] of [
    [8, `- ${fence}html\n  <!--\n  ${fence}`, `- ${fence}html\n  -->\n  ${fence}`],
    [8, `> ${fence}html\n> <!--\n> ${fence}`, `> ${fence}html\n> -->\n> ${fence}`],
    [4, 'See `` `<!-- `` below:', 'End `` -->` ``.'],
    // Each sample ends where Markdown ends it, so the next one is still a sample.
    [9, `- ${fence}\n  a\n  ${fence}\n\n${fence}\n<!--\n${fence}`, '-->'],
    [9, `- ${fence}\n  a\n\nText\n${fence}\n<!--\n${fence}`, '-->'],
    [8, `${fence}\n    ${fence}\n<!--\n${fence}a\n${fence}`, '-->'],
    [7, `~~~\n${fence}\n<!--\n~~~`, '-->'],
    [4, '    <!--', '-->'],
    [1, '<!--', '--> Text'],
  ])
    assert.equal(total('a.md', before, end), count, before);
});

test('only the named lock files, binaries and rows of the two tables are left out', () => {
  const text = 'a\nb\n';
  const files = {
    'pnpm-lock.yaml': text,
    'packages/meal/src/pnpm-lock.yaml': text,
    'packages/meal/src/a.png': text,
    'packages/meal/src/nul.ts': '// \0\nconst a = 1;\n',
    'docs/user-features.md': `| \`diet\` | none |\n${text}`,
    'docs/code-size-budgets.md': `| \`docs\` | 2 |\n${text}`,
    'docs/code-size-changes/meal.md': text,
    'docs/code-size-changes/meal.mjs': text,
    'docs/code-size-changes/old/meal.md': text,
  };
  const paths = new Set(Object.keys(files));
  const areas = measure({ paths, symlinks: new Set(), readFile: (path) => files[path] });
  assert.deepEqual(
    [...areas],
    [
      ['docs', 8],
      ['packages/meal', 3],
    ],
  );
});

test('tests are counted beside the area they belong to', () => {
  for (const [path, area] of [
    ['apps/mobile/App.tsx', 'apps/mobile'],
    ['apps/mobile/e2e/Probe.tsx', 'apps/mobile (tests)'],
    ['apps/mobile/src/diet/Meal.tsx', 'apps/mobile/src/diet'],
    ['apps/mobile/src/diet/__tests__/Meal.test.tsx', 'apps/mobile/src/diet (tests)'],
    ['apps/mobile/src/diet/testSupport/meal.ts', 'apps/mobile/src/diet (tests)'],
    ['apps/mobile/ios/Navigation/Bar.swift', 'apps/mobile/ios'],
    ['apps/mobile/ios/OrotUITests/Bar.swift', 'apps/mobile/ios (tests)'],
    ['packages/rag/src/index.ts', 'packages/rag'],
    ['packages/README.md', 'packages'],
    ['scripts/ci/tests/a.test.mjs', 'scripts (tests)'],
    ['AGENTS.md', 'repository root'],
  ])
    assert.equal(areaOf(path), area, path);
});
