#!/usr/bin/env bash
# Rebuilds public/sfx from the raw CC0 packs (see public/sfx/CREDITS.md): usage build-sfx.sh <swings dir> <clashes dir>
# Each clip: mono, leading silence trimmed (a 10 ms lead-in kept so the transient isn't clipped), faded out, peak-normalised, Vorbis.
set -euo pipefail
swings="$1"; clashes="$2"; out="$(dirname "$0")/../public/sfx"
mkdir -p "$out"
prep() { # in out max_seconds
  ffmpeg -v error -y -i "$1" -ac 1 -af "silenceremove=start_periods=1:start_threshold=-38dB:start_silence=0.01,atrim=0:$3,afade=t=out:st=$(awk "BEGIN{printf \"%.2f\", $3 - 0.12}"):d=0.12,loudnorm=I=-20:TP=-2:LRA=7" -ar 44100 -c:a libvorbis -q:a 3 "$2"
}
i=1; for f in "$swings"/*.ogg; do prep "$f" "$out/swing$i.ogg" 0.7; i=$((i+1)); done
i=1; for f in "$clashes"/*.ogg; do prep "$f" "$out/clash$i.ogg" 1.0; i=$((i+1)); done
