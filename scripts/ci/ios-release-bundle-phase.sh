#!/bin/sh
set -eu

# Replaces React Native's bundle script in the Xcode phase of the hosted Release test product.
# React Native's with-environment.sh supplies NODE_BINARY from apps/mobile/ios/.xcode.env.
exec "$NODE_BINARY" "$(dirname "$0")/ios-release-bundle.mjs" phase
