import { toolFreeModelSteps } from '../toolFreeModelSteps';
import { maintainedSourceFiles } from '../../../test-support/maintainedSourceFiles';

// The mobile tsconfig has no Node types; Jest runs this test in Node.
declare const require: (specifier: string) => unknown;
declare const __dirname: string;

const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};
const { relative, resolve } = require('node:path') as {
  relative(from: string, to: string): string;
  resolve(...paths: string[]): string;
};

const mobileSrc = resolve(__dirname, '../..');
const packagesSrc = resolve(mobileSrc, '../../../packages');
/** An object property that hands a model step an empty tool list. Test
 * fixtures and support files may still pass one; they are not model steps. */
const emptyToolList = /\btools:\s*\[\s*\]/u;
const support =
  /(?:^|\/)(?:testSupport|testing|__fixtures__)\/|Fixtures?\.tsx?$|TestSupport\.tsx?$/u;

function modulesWithEmptyToolList(root: string) {
  return maintainedSourceFiles(root)
    .map(path => relative(root, path))
    .filter(path => !support.test(path))
    .filter(path =>
      emptyToolList.test(readFileSync(resolve(root, path), 'utf8')),
    );
}

test('every model step without tools is on the tool-free list', () => {
  const listed = toolFreeModelSteps.map(step => step.module);
  expect(new Set(listed).size).toBe(listed.length);
  // An unlisted empty tool list fails, and so does a stale entry.
  expect(modulesWithEmptyToolList(mobileSrc).sort()).toEqual(
    [...listed].sort(),
  );
  for (const step of toolFreeModelSteps) {
    expect(step.reason.trim()).not.toBe('');
    expect(Number.isInteger(step.decidedBy) && step.decidedBy > 0).toBe(true);
  }
});

test('the shared runtime passes no step an empty tool list of its own', () => {
  // The agent runtime may forward an approved empty list; it never makes one.
  for (const path of modulesWithEmptyToolList(packagesSrc))
    expect(readFileSync(resolve(packagesSrc, path), 'utf8')).toMatch(
      /approved\.tools\?\.length === 0/u,
    );
});
