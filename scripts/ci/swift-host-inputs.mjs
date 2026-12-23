import { basename } from 'node:path';
import { isToolInput, toolClosure } from './ci-tool-closure.mjs';
import { moduleReferences } from './module-references.mjs';
import { scriptPhaseClosure } from './script-closure.mjs';
import { preloadReferences, workflowReferences } from './workflow-references.mjs';
import { testTargetSources } from './xcode-test-target-sources.mjs';

const WORKFLOW = '.github/workflows/unit-test.yml';
const RUNNER = 'scripts/tests/native-swift-regressions-host.sh';
const HOST_TESTS = 'scripts/tests/';
const PROJECT = 'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj';
const SCHEME = 'apps/mobile/ios/OrotMobile.xcodeproj/xcshareddata/xcschemes/OrotMobile.xcscheme';
// The selection job that decides whether the host runs.
const DECISION = [
  'scripts/ci/select-changed-paths.mjs',
  'scripts/ci/swift-host-selection.mjs',
  'scripts/ci/swift-host-recovery.mjs',
];
// Reads whose targets cannot be told from the text: a directory search, or a Swift file name with a
// computed part. A whole computed name, as in "$directory/$source.swift", takes its value from a word.
const UNBOUNDED_READ =
  /\breaddir|\bopendir|\bglob(?:Sync)?\s*\(|\bfind\s+["'$./]|\w\$\{[^}]*\}\w*\.swift|\w\$\w+\.swift|\$\{[^}]*\}\w+\.swift/;

function expandBraces(text) {
  const expanded = text.replace(
    /([\w./+-]*)\{(\w+(?:,\w+)+)\}([\w.+-]*)/g,
    (_, before, choices, after) =>
      choices
        .split(',')
        .map((choice) => before + choice + after)
        .join(' '),
  );
  return expanded === text ? text : expandBraces(expanded);
}

/** Return a check for whether the host sources mention a Swift file by name or shell pattern. */
function mentionedSwiftFiles(texts) {
  const words = new Set();
  const patterns = [];
  for (const text of texts.map(expandBraces)) {
    for (const [word] of text.matchAll(/[\w+]+/g)) words.add(word);
    for (const [pattern] of text.matchAll(/[\w+?*[\]-]*[*?[][\w+?*[\]-]*\.swift\b/g))
      patterns.push(new RegExp('^' + pattern.slice(0, -6).replace(/\W+/g, '.*') + '$'));
  }
  return (path) => {
    const name = basename(path, '.swift');
    return words.has(name) || patterns.some((pattern) => pattern.test(name));
  };
}

/** The job's own steps, so that a tool added to the job joins its inputs without another list. */
function hostJob(workflowText) {
  const job = /^ {2}host_regressions:\n(?: {4}.*\n|\s*\n)+/m.exec(workflowText)?.[0];
  if (!job?.includes(RUNNER)) throw new Error('Swift host job not found');
  return job;
}

/**
 * Derive what the host regression job can read. Tools are the closure of the job's steps. Every host
 * test and iOS source stays an input except two groups the host only reads by name: the Swift sources
 * of one Xcode test target and the project file, when no host test mentions them. Throws when a read
 * cannot be bounded, and callers then keep the whole trees.
 */
export function swiftHostInputs(files) {
  const texts = [...files.paths]
    .filter((path) => path.startsWith(HOST_TESTS))
    .map((path) => files.readFile(path));
  const job = hostJob(files.readFile(WORKFLOW));
  const tools = toolClosure(files, [RUNNER], { texts: [job, ...texts] });
  tools.unresolved.push(...workflowReferences(job).unresolved, ...preloadReferences(job));
  if (tools.unresolved.length || texts.some((text) => UNBOUNDED_READ.test(text)))
    throw new Error('Swift host reads cannot be bounded');
  for (const path of [...DECISION, ...scriptPhaseClosure(files, DECISION.slice(1))]) {
    if (moduleReferences(files.readFile(path)).unresolved.length)
      throw new Error('Swift host decision cannot be followed');
    tools.paths.add(path);
  }
  const mentioned = mentionedSwiftFiles(texts);
  const unread = new Set(
    [...testTargetSources(files, PROJECT, SCHEME)].filter(
      (path) => path.endsWith('.swift') && !mentioned(path),
    ),
  );
  if (!texts.some((text) => /pbxproj|xcodeproj/.test(text))) unread.add(PROJECT);
  return { tools, unread };
}

export const isHostTool = (path, inputs) => isToolInput(path, inputs.tools);
