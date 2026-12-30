import assert from 'node:assert/strict';
import test from 'node:test';
import { areaOf, countCodeLines, measure } from '../code-size.mjs';

test('blank lines and comments do not count in any language', () => {
  const script =
    '// a\n\nconst a = 1; // b\n/* c\n d\n*/\nconst b = <a>\n{/* e */}\n</a>;\n  /* f */ call();\n';
  assert.equal(countCodeLines(script, 'a.tsx'), 4);
  assert.equal(countCodeLines('# a\n\nrun: b # c\n', 'a.yml'), 1);
  assert.equal(countCodeLines('<!-- a b -->\n<c/>\n', 'a.plist'), 1);
  assert.equal(countCodeLines('# Heading\n\nText\n', 'a.md'), 2);
  assert.equal(countCodeLines('{\n  "a": "// b"\n}\n', 'a.json'), 3);
});

test('a comment mark inside a text of a script hides nothing after it', () => {
  const after = 'one();\ntwo();\n';
  assert.equal(countCodeLines(`const a = \`\n/*\`;\n${after}`, 'a.ts'), 4);
  assert.equal(countCodeLines(`const a = /[/*]/;\nconst b = '/*';\n${after}`, 'a.mjs'), 4);
  assert.equal(countCodeLines(`<a>{"/*"}</a>;\n${after}`, 'a.tsx'), 3);
  // A comment that starts behind code leaves only the code.
  assert.equal(countCodeLines('const x = 1; /* a\nb\n*/\n', 'a.ts'), 1);
});

test('outside scripts only a line that is a whole comment is left out', () => {
  for (const [path, comments, code] of [
    ['a.swift', ['// a', '  /// a', '/* a */', '  /* a */  '], ['/* a */ b()', 'b() // a']],
    ['a.mm', ['// a', '/* a */'], ['/* a */ b(); /* c */', '/*/', '#import "a.h"']],
    ['a.md', ['<!-- a -->', '  <!-- a -->'], ['<!-- a --> b', 'b <!-- a -->', '-->']],
    ['a.plist', ['<!-- a -->'], ['<a/> <!-- a -->', '<!-- a --> <b/> <!-- c -->']],
    ['a.sh', ['# a', '  # a'], ['run # a']],
  ]) {
    for (const line of comments) assert.equal(countCodeLines(line, path), 0, line);
    for (const line of code) assert.equal(countCodeLines(line, path), 1, line);
  }
  // A comment over several lines counts, also where it starts behind code.
  for (const text of ['/* a\nb\n*/', 'const x = 1; /* a\nb\n*/'])
    assert.equal(countCodeLines(text, 'a.swift'), 3);
  assert.equal(countCodeLines('<!-- a\nb\n-->', 'a.md'), 3);
});

test('a comment mark in a text or a sample never hides the lines after it', () => {
  const after = 'one();\n'.repeat(500);
  const fence = '```';
  const samples = {
    'a.swift': [
      ['let a = "/*"\nlet b = """\n/*\n"""', 'let b = "*/"'],
      ['let a = #"\\"# + #"/*"#', 'let b = #"*/\\"#'],
      ['let a = #"""\n"""\n/*\n"""#', 'let b = "*/"'],
      ['let a = ##"x"#/*"##\nlet b = ###"""\n""#"\n/*\n"""###', 'let c = "*/"'],
      ['let a = #"\\#(f("/*"))"#\nlet b = "\\(f("/*", (1)))"', 'let c = "*/"'],
      ['let a = #/\n/*\n/#', 'let b = #/\n*/\n/#'],
      ['let a = /a\\/*/', 'let b = /b*/'],
    ],
    'a.mm': [
      ['const char* a = R"(\n/*\n)";', 'const char* b = R"(\n*/\n)";'],
      ['const char* a = R"d(")d"; const char* b = "/*";', 'const char* c = "*/";'],
      ['int x = 1\'000; const char* s = "\'/*";', 'const char* c = "*/";'],
    ],
    'a.md': [
      [`${fence}html\n<!-- a\n${fence}`, 'End `-->`.'],
      [`- ${fence}html\n  <!--\n  ${fence}`, `- ${fence}html\n  -->\n  ${fence}`],
      [`> ${fence}html\n> <!--\n> ${fence}`, `> ${fence}html\n> -->\n> ${fence}`],
      ['See `` `<!-- `` below:', 'End `` -->` ``.'],
      ['See ``` ``<!-- ``` below:', 'End ``` -->`` ```.'],
      [` ${fence}html\n<!-- a\n ${fence}`, 'End `-->`.'],
      [`   ${fence}html\n<!-- a\n   ${fence}`, 'End `-->`.'],
      [`${fence}\`md\n${fence}html\n<!-- a\n${fence}\n${fence}\``, 'End `-->`.'],
    ],
    'a.xml': [['<a><![CDATA[<!--]]></a>', '<a><![CDATA[-->]]></a>']],
  };
  for (const [path, marks] of Object.entries(samples))
    for (const [start, end] of marks) {
      const text = `${start}\n${after}${end}\n`;
      const lines = text.trim().split('\n').length;
      assert.equal(countCodeLines(text, path), lines, start);
      assert.equal(countCodeLines(text.replaceAll('\n', '\r\n'), path), lines, start);
    }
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
