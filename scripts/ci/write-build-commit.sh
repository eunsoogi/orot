#!/bin/sh
set -eu

# Xcode build phase: names the commit of this build for the record of the latest starts.
# A source tree without Git history still builds; its starts then say "unknown".
root=$(CDPATH='' cd "$(dirname "$0")/../.." && pwd)
commit=$(git -C "$root" rev-parse --verify HEAD 2>/dev/null) || commit=unknown
directory="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
mkdir -p "$directory"
printf '%s\n' "$commit" >"$directory/BuildCommit.txt"
