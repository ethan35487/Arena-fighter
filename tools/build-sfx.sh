#!/usr/bin/env bash
# Rebuilds public/sfx from the raw CC0 packs (see public/sfx/CREDITS.md): usage build-sfx.sh <swings dir> <clashes dir>
# Optional third arg adds the heavy set (see below).
# Each clip: mono, leading silence trimmed (a 10 ms lead-in kept so the transient isn't clipped), faded out, peak-normalised, Vorbis.
set -euo pipefail
swings="$1"; clashes="$2"; out="$(dirname "$0")/../public/sfx"
mkdir -p "$out"
prep() { # in out max_seconds
  ffmpeg -v error -y -i "$1" -ac 1 -af "silenceremove=start_periods=1:start_threshold=-38dB:start_silence=0.01,atrim=0:$3,afade=t=out:st=$(awk "BEGIN{printf \"%.2f\", $3 - 0.12}"):d=0.12,loudnorm=I=-20:TP=-2:LRA=7" -ar 44100 -c:a libvorbis -q:a 3 "$2"
}
i=1; for f in "$swings"/*.ogg; do prep "$f" "$out/swing$i.ogg" 0.7; i=$((i+1)); done
i=1; for f in "$clashes"/*.ogg; do prep "$f" "$out/clash$i.ogg" 1.0; i=$((i+1)); done

# Heavy steel clashes (block, clash, perfect parry, guard break): optional third arg = unpacked "Medieval SFX weapon on weapon 1 of 2" dir.
# Each pick is "file|start seconds" of one hit inside a long multi-hit recording: 0.9 s, mono, normalised, Vorbis.
if [ -n "${3:-}" ]; then
  picks=(
    "Mace Spear Blade.wav|3.15" "Axe Norse Sword Blade on Blade.wav|2.07" "Mace Spear Blade.wav|6.21"
    "Axe Spear Blade on Blade.wav|2.5" "Mace Norse Sword Blade.wav|0.57"
    "Mace Norse Sword Blade.wav|3.63" "Mace Seax Blade.wav|0.9" "Axe Norse Sword Blade on Blade.wav|4.03"
  )
  i=1
  for p in "${picks[@]}"; do
    ffmpeg -v error -y -ss "${p#*|}" -t 0.9 -i "$3/${p%|*}" -ac 1 -af "afade=t=out:st=0.7:d=0.2,loudnorm=I=-15:TP=-2:LRA=7" -ar 44100 -c:a libvorbis -q:a 3 "$out/heavy$i.ogg"
    i=$((i+1))
  done
fi
