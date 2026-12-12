#!/usr/bin/env bash
set -euo pipefail
if [[ $# == 0 ]]; then
  echo 'PLAN ONLY: one pinned LiteRT conversation.cc arm64/iPhoneOS 17.0 object; no link, tests, models, upload, device, or #3595 rerun.'
  exit 0
fi
[[ $# == 1 && $1 == --approved-local-object ]] || exit 64
[[ $(uname -s) == Darwin && $(uname -m) == arm64 ]]
: "${DEVELOPER_DIR:=/Applications/Xcode_26.3.app/Contents/Developer}"
export DEVELOPER_DIR
[[ $(xcodebuild -version | tail -1) == 'Build version 17C529' ]]
: "${LITERT_REVIEWED_SOURCE:?need a private vendor checkout with only exact V1 strict patch applied}"
: "${LITERT_BAZEL_761:?need approved official local Bazel 7.6.1 binary}"
[[ "$LITERT_BAZEL_761" == /* && -x "$LITERT_BAZEL_761" ]]
[[ $( "$LITERT_BAZEL_761" --version ) == 'bazel 7.6.1' ]]
cd "$LITERT_REVIEWED_SOURCE"
[[ $(git rev-parse HEAD) == 5a1cfa11ddc9c46c81a9641224ab4204c1ae8f83 ]]
[[ $(git hash-object c/BUILD) == cca1092ca95aeb261b5c70afad0a301bfe677681 ]]
[[ $(git hash-object c/conversation.cc) == d77af0bc9f832a53c55404e2b1f7b778a9e16c11 ]]
[[ $(git hash-object c/conversation.h) == fa7a6e530fb24ae8e78aaa43658b4de06cd6a70a ]]
[[ $(git hash-object c/conversation_internal.h) == 1a32db4e15fa3ef526c80f4d06ad4ab4e7b93fe5 ]]
[[ $(git diff --name-only | LC_ALL=C sort) == $'c/conversation.cc\nc/conversation.h\nc/conversation_internal.h' ]]
[[ -z $(git diff --cached --name-only) && -z $(git ls-files --others --exclude-standard) ]]
unset GH_TOKEN GITHUB_TOKEN GOOGLE_APPLICATION_CREDENTIALS AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN

tmp=$(mktemp -d "${TMPDIR:-/tmp}/orot-litert-object.XXXXXXXX")
# Entire vendor checkout is explicitly private. Restore only the exact
# temporary BUILD leaf; no checked-in workflow/default source is changed.
cp c/BUILD "$tmp/vendor.BUILD"
trap 'cp "$tmp/vendor.BUILD" c/BUILD' EXIT
cat >> c/BUILD <<'BUILD'

# Detached evidence only. Same C header context as the shared library, but
# the selected Bazel output group compiles only this single source object.
cc_library(
    name = "orot_strict_conversation_object",
    srcs = ["conversation.cc"],
    copts = ["-fvisibility=hidden"],
    deps = ENGINE_COMMON_DEPS + [
        ":conversation_headers",
        ":embedding_engine_headers",
        ":engine_headers",
        ":experimental_headers",
        ":model_info_headers",
        ":model_sync_headers",
        "//runtime/engine:engine_impl_selected",
        "//sync:model_sync",
    ],
)
BUILD
cat > "$tmp/downloads.cfg" <<'DOWNLOADS'
allow github.com
allow githubusercontent.com
allow bazel.build
allow bazelbuild.github.io
allow storage.googleapis.com
allow maven-central.storage-download.googleapis.com
allow maven-central.storage.googleapis.com
allow maven.google.com
allow maven.apache.org
allow repo1.maven.org
allow crates.io
allow static.rust-lang.org
allow pypi.org
allow pythonhosted.org
allow python.org
allow zlib.net
block *
all_blocked_message Dependency outside reviewed library-build download hosts.
DOWNLOADS
export TMP_PROOF="$tmp"
export TARGET_PROOF='//c:orot_strict_conversation_object'
python3 <<'PY'
import atexit, json, os, pathlib, signal, subprocess, time

deadline = time.monotonic() + 570
tmp = pathlib.Path(os.environ['TMP_PROOF'])
target = os.environ['TARGET_PROOF']
cli = [os.environ['LITERT_BAZEL_761'], '--max_idle_secs=30', '--nosystem_rc', '--nohome_rc',
       '--output_user_root=' + str(tmp/'bazel')]
flags = ['--config=ios_arm64', '--ios_minimum_os=17.0', '--deleted_packages=swift',
         '--jobs=3', '--output_groups=compilation_outputs',
         '--experimental_downloader_config=' + str(tmp/'downloads.cfg')]
@atexit.register
def stop_own_bazel():
    try:
        subprocess.run(cli+['shutdown'], timeout=10, check=False)
    except subprocess.TimeoutExpired:
        print('Private Bazel shutdown did not return within 10s; no rerun.')
def bazel(command, args, output=None):
    timeout = deadline - time.monotonic()
    if timeout <= 0:
        raise SystemExit('Object proof budget exhausted before subprocess.')
    with subprocess.Popen(cli + [command] + flags + args, stdout=output,
                          start_new_session=True) as proc:
        try:
            code = proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGTERM)
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()
            raise SystemExit('Object proof budget exhausted; no success claimed.')
        if code:
            raise SystemExit(code)

with (tmp/'actions.json').open('w') as f:
    bazel('aquery', ['--output=jsonproto',
        'inputs("(^|/)c/conversation[.]cc$", mnemonic("CppCompile", '+target+'))'], f)
graph = json.loads((tmp/'actions.json').read_text())
fragments = {str(x['id']): x for x in graph['pathFragments']}
def fragment(key):
    data = fragments[str(key)]
    return (fragment(data['parentId']) + '/' if 'parentId' in data else '') + data['label']
artifacts = {str(x['id']): fragment(x['pathFragmentId']) for x in graph['artifacts']}
actions = [x for x in graph['actions'] if x['mnemonic']=='CppCompile']
assert 1 <= len(actions) <= 2, 'Expected exact conversation.cc (PIC and/or non-PIC)'
objects = []
for action in actions:
    outputs = [artifacts[str(key)] for key in action['outputIds']]
    exact = [p for p in outputs if p.startswith('bazel-out/') and
             '/c/_objs/orot_strict_conversation_object/' in p and
             p.endswith(('/conversation.o','/conversation.pic.o'))]
    assert len(exact)==1, 'Unexpected CppCompile outputs'
    objects.extend(exact)
# Refuse any extra compile/link as a top-level proof request. Bazel selects the
# genuine generated headers/tool dependencies for the single requested object.
bazel('build',[target])
with (tmp/'execroot.path').open('w') as f:
    bazel('info',['execution_root'],f)
root = pathlib.Path((tmp/'execroot.path').read_text().strip())
built=[root/p for p in objects if (root/p).is_file()]
assert len(built)==1, 'Expected exactly one selected conversation.cc object'
obj=built[0].resolve(strict=True)
assert obj.is_file() and obj.is_relative_to(tmp.resolve()), 'Object escaped sandbox output'
(tmp/'object.path').write_text(str(obj))
PY
obj=$(cat "$tmp/object.path")
[[ $(xcrun lipo -archs "$obj") == arm64 ]]
build_info=$(xcrun otool -l "$obj")
[[ $(awk '$1=="platform"{print $2}' <<<"$build_info") =~ ^(2|IOS|iOS)$ ]]
[[ $(awk '$1=="minos"{print $2}' <<<"$build_info") =~ ^17[.]0([.]0)?$ ]]
exports=$(xcrun nm -gU "$obj")
grep -E '[[:space:]]_litert_lm_orot_conversation_create_strict$' <<<"$exports" >/dev/null
grep -E '[[:space:]]_litert_lm_orot_conversation_send_strict_stream$' <<<"$exports" >/dev/null
printf 'one exact source CppCompile; Mach-O object only; ios=17.0 arm64 strict_symbols=2\n'
shasum -a 256 "$obj" | awk '{ print "object_sha256=" $1 }'
