import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Exact 5a1cfa11 source after the audited V1, V2, CPU sequence.
const baseline = {
  'c/BUILD': '28720bd61353d292655310c6b3fea7882f129848522cb5b9f7f844c80cef28b3',
  'c/conversation.cc': '1b5e28540200a3df87f2ec6d3d74b94638c99dc749654dca34f550ecafd4271e',
  'c/conversation.h': '5ea55258af525152b8318c11e9ed15db03f812207b971bd27c4fbe092b17902b',
  'c/engine.h': '6fd47f1cf8556c3ac3f77d70492a2b6b05cc59865c354ed34c4c332d0f27af5e',
};
const fragments = {
  'c/orot_tool_receiver_v2.h': '3a9d5824f784677e6dadc8c4c33f73c32d1c33bf316f0f89c845682af8009a2b',
  'c/orot_tool_receiver_config_v2.inc':
    'c30ec6b6d080ac188243772fab4deaf2fb72d552f0634d19dac97bf57835637c',
  'c/orot_tool_receiver_state_v2.inc':
    '4d92d1f5709cc8ab1ea329a4a9c96d26207f00605597b2addaffd9f58d6f04b8',
  'c/orot_tool_receiver_exports_v2.inc':
    '0fa50e415c0eae3778ee6c8513ad1707c622783d9b85d607c77bb32cab31ae4c',
};
const finalTarget = 'orot_litert_lm_cpu_ios_proof';
const typedTarget = 'orot_litert_lm_cpu_ios_typed_receiver_v2';
const translationPath = 'c/orot_typed_receiver_conversation_v2.cc';
const target = `\ncc_binary(\n    name = "${finalTarget}",`;
const guard =
  '\n#if defined(OROT_LITERT_LM_TOOL_RECEIVER_V2)\n' +
  '#include <mutex>\n#include <vector>\n' +
  '#include "c/orot_tool_receiver_config_v2.inc"\n' +
  '#include "c/orot_tool_receiver_state_v2.inc"\n' +
  '#include "c/orot_tool_receiver_exports_v2.inc"\n#endif\n';

function exact(condition, failure) {
  if (!condition) throw new Error(failure);
}

function readAll(pins, read) {
  return Object.fromEntries(
    Object.entries(pins).map(([path, hash]) => {
      const value = read(path);
      exact(
        value.endsWith('\n') && createHash('sha256').update(value).digest('hex') === hash,
        'Unexpected source bytes: ' + path,
      );
      return [path, value];
    }),
  );
}

function replaceOnce(text, original, replacement) {
  exact(text.split(original).length === 2, 'Unexpected supplier source anchor');
  return text.replace(original, () => replacement);
}

function patch(path, before, after) {
  const lines = (value) => value.slice(0, -1).split('\n');
  let old = before ? lines(before) : [];
  let next = lines(after);
  let start = 1;
  // Share the line context around the changed interval; never emit the entire source file.
  let head = 0;
  while (head < old.length && old[head] === next[head]) head++;
  let tail = 0;
  while (tail < old.length - head && old.at(-tail - 1) === next.at(-tail - 1)) tail++;
  if (head > 3) {
    start += head - 3;
    old = old.slice(head - 3);
    next = next.slice(head - 3);
    head = 3;
  }
  if (tail > 3) {
    old = old.slice(0, old.length - tail + 3);
    next = next.slice(0, next.length - tail + 3);
    tail = 3;
  }
  const prefix = (marker, values) => values.map((line) => marker + line);
  return [
    `diff --git a/${path} b/${path}`,
    ...(before ? [] : ['new file mode 100644']),
    before ? `--- a/${path}` : '--- /dev/null',
    `+++ b/${path}`,
    `@@ -${before ? start : 0},${old.length} +${start},${next.length} @@`,
    ...prefix(' ', old.slice(0, head)),
    ...prefix('-', old.slice(head, old.length - tail)),
    ...prefix('+', next.slice(head, next.length - tail)),
    ...prefix(' ', old.slice(old.length - tail)),
    '',
  ].join('\n');
}

/** A separate typed target and generated TU; the final-only supplier never includes these. */
export function prepareTypedReceiverSource(readBaseline, readFragments) {
  const vendor = readAll(baseline, readBaseline);
  const reviewed = readAll(fragments, readFragments);
  exact(
    /typedef void \(\*LiteRtLmStreamCallback\)\(void\* callback_data,\s*const LiteRtLmStreamChunk\* chunk\);/.test(
      vendor['c/engine.h'],
    ),
    'Pinned callback ABI must be context-first',
  );
  const build = vendor['c/BUILD'];
  const start = build.indexOf(target);
  const end = build.indexOf('\n)', start);
  exact(start >= 0 && end > start && build.split(target).length === 2, 'CPU target not exact');
  const original = build.slice(start, end + 2);
  const withFragments = replaceOnce(
    original,
    '        "conversation.cc",\n',
    `        "${translationPath.slice(2)}",\n` +
      [
        'orot_tool_receiver_config_v2.inc',
        'orot_tool_receiver_state_v2.inc',
        'orot_tool_receiver_exports_v2.inc',
        'orot_tool_receiver_v2.h',
      ]
        .map((file) => `        "${file}",\n`)
        .join(''),
  );
  const definition = '    copts = ["-fvisibility=hidden"],\n';
  const withDefine = replaceOnce(
    withFragments,
    definition,
    definition + '    local_defines = ["OROT_LITERT_LM_TOOL_RECEIVER_V2=1"],\n',
  );
  const name = replaceOnce(withDefine, finalTarget, typedTarget);
  const compatibility =
    '    target_compatible_with = ["@platforms//os:ios", "@platforms//cpu:arm64"],\n';
  const typed = replaceOnce(
    name,
    compatibility,
    '    target_compatible_with = ["@platforms//os:ios", "@platforms//cpu:arm64"] + select({\n' +
      '        "//build_config:ios_arm64": [],\n' +
      '        "//conditions:default": ["@platforms//:incompatible"],\n' +
      '    }) + select({\n' +
      '        "//build_config:disable_fst_constraints": [],\n' +
      '        "//conditions:default": ["@platforms//:incompatible"],\n' +
      '    }) + select({\n' +
      '        "//build_config:disable_llguidance": ["@platforms//:incompatible"],\n' +
      '        "//conditions:default": [],\n' +
      '    }),\n',
  );
  const body = vendor['c/conversation.cc'];
  // Exactly the two call sites that must agree with the verified engine.h signature.
  const path = 'c/orot_tool_receiver_state_v2.inc';
  reviewed[path] = replaceOnce(
    replaceOnce(
      reviewed[path],
      'Observe(const LiteRtLmStreamChunk* chunk, void* opaque)',
      'Observe(void* opaque, const LiteRtLmStreamChunk* chunk)',
    ),
    'sink(chunk, data)',
    'sink(data, chunk)',
  );
  return [
    patch('c/BUILD', build, replaceOnce(build, original, original + '\n' + typed)),
    patch(translationPath, null, body + guard),
    ...Object.entries(reviewed).map(([path, content]) => patch(path, null, content)),
  ].join('');
}

function canonicalReader(root) {
  exact(root?.startsWith('/') && realpathSync(root) === root, 'Expected a canonical local root');
  return (relative) => {
    const filename = join(root, relative);
    const metadata = lstatSync(filename);
    exact(
      metadata.isFile() && metadata.size <= 512 * 1024 && realpathSync(filename) === filename,
      'Expected a bounded, unlinked source file',
    );
    return readFileSync(filename, 'utf8');
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  exact(
    !process.env.CI && !process.env.GITHUB_ACTIONS && process.argv.length === 4,
    'Use local pinned vendor and reviewed fragment roots; no CI',
  );
  process.stdout.write(
    prepareTypedReceiverSource(canonicalReader(process.argv[2]), canonicalReader(process.argv[3])),
  );
}
