#!/bin/sh
# Launch the harness with the tmux shim FIRST on PATH (bun's execFileSync
# resolves PATH at process launch, not per-call).
DIR="$(cd "$(dirname "$0")" && pwd)"
TMP="$DIR/.tmuxshim.tmp"
rm -rf "$TMP"
mkdir -p "$TMP"
printf '#!/bin/sh\necho "$@" >> "%s/tmux.log"\n' "$TMP" > "$TMP/tmux"
chmod 755 "$TMP/tmux"
PATH="$TMP:$PATH" bun "$DIR/tmuxSinkHarness.ts"
