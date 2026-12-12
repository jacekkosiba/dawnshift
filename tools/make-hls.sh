#!/usr/bin/env bash
# Generuje strumienie HLS do testu (test/hls/alarm-<N>min.m3u8): N minut ciszy + 60 s sygnału.
# Wymaga: node, ffmpeg (macOS: brew install ffmpeg; Ubuntu: apt install ffmpeg).
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
node --input-type=module -e "
import { alarmSamples, encodeWav } from './test/lib.js';
import { writeFileSync } from 'node:fs';
writeFileSync('$tmp/alarm.wav', Buffer.from(encodeWav(22050, alarmSamples(22050, 60, 0.6))));
"
rm -rf test/hls && mkdir -p test/hls
for n in 1 2 5 10; do
  ffmpeg -loglevel error -f lavfi -t $((n * 60)) -i anullsrc=r=22050:cl=mono -i "$tmp/alarm.wav" \
    -filter_complex '[0:a][1:a]concat=n=2:v=0:a=1' -c:a aac -b:a 32k -ac 1 -ar 22050 \
    -f hls -hls_time 10 -hls_playlist_type vod -hls_segment_filename "test/hls/a${n}_%03d.ts" \
    "test/hls/alarm-${n}min.m3u8"
done
echo "OK: $(ls test/hls | wc -l | tr -d ' ') plików, $(du -sh test/hls | cut -f1)"
