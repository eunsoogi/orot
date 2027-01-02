#!/usr/bin/env bash
set -eu

# Translate an inherited no-color preference to the documented FORCE_COLOR=0
# convention before Metro/Jest fork workers. Their own color setting would
# otherwise conflict. Preserve default terminal detection and explicit FORCE_COLOR,
# including conflicting caller values, and leave all warning streams untouched.
if [ "${FORCE_COLOR+x}" != x ] &&
  { [ "${NO_COLOR+x}" = x ] || [ "${NODE_DISABLE_COLORS+x}" = x ]; }; then
  unset NO_COLOR NODE_DISABLE_COLORS
  export FORCE_COLOR=0
fi
exec "$@"
