// The mobile tsconfig has no Node types; Jest runs the callers in Node.
declare const require: (specifier: string) => unknown;
export {};

const { readdirSync, statSync } = require('node:fs') as {
  readdirSync(path: string): string[];
  statSync(path: string): { isDirectory(): boolean };
};
const { join } = require('node:path') as {
  join(...paths: string[]): string;
};

/** Maintained TypeScript source under a directory: `__tests__` folders and
 * `*.test.ts(x)` files are left out, so source-scanning tests see only the
 * modules that ship. */
export function maintainedSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap(name => {
    const path = join(directory, name);
    if (statSync(path).isDirectory())
      return name === '__tests__' ? [] : maintainedSourceFiles(path);
    return /\.tsx?$/u.test(name) && !/\.test\.tsx?$/u.test(name) ? [path] : [];
  });
}
