#!/usr/bin/env bash
# Add Candy to this niri session only. The managed source config stays untouched.
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"
config="${NIRI_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/niri/config.kdl}"
if [[ "${1:-}" == "--restore" ]]; then
    niri validate --config "$config"
    exec niri msg action load-config-file --path "$config"
fi
launcher="$dir/build/candy/bin/candy-capture"
if [[ ! -x "$launcher" ]]; then
    echo "请先构建 desktop/build/candy，详见 desktop/README.md" >&2
    exit 1
fi
umask 077
overlay="${XDG_RUNTIME_DIR:?请在 niri 会话内运行}/candy-capture.kdl"
tmp="$(mktemp "$overlay.XXXXXX")"
python3 - "$config" "$dir/niri.kdl" "$launcher" > "$tmp" <<'PY'
from pathlib import Path
import json, sys
base, rules, launcher = sys.argv[1:]
print("include", json.dumps(base, ensure_ascii=False))
print(Path(rules).read_text().replace('spawn "candy-capture"', 'spawn ' + json.dumps(launcher, ensure_ascii=False)))
PY
niri validate --config "$tmp"
mv -f "$tmp" "$overlay"
niri msg action load-config-file --path "$overlay"
