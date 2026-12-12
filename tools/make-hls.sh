#!/usr/bin/env bash
# Generuje pliki HLS do testu:
# - test/hls/alarm-<N>min.m3u8: gotowe strumienie (N minut ciszy + 60 s sygnału), sposób 4;
# - test/hls/silence60.ts, silence1.ts, alarm.m3u8 + alarm_*.ts, segments.json: klocki,
#   z których strona składa playlistę na dowolną godzinę (sposób 5).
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
enc=(-c:a aac -b:a 32k -ac 1 -ar 22050)
for d in 60 1; do
  ffmpeg -loglevel error -f lavfi -t "$d" -i anullsrc=r=22050:cl=mono "${enc[@]}" -f mpegts "test/hls/silence${d}.ts"
done
ffmpeg -loglevel error -i "$tmp/alarm.wav" "${enc[@]}" -f hls -hls_time 10 -hls_playlist_type vod \
  -hls_segment_filename "test/hls/alarm_%03d.ts" test/hls/alarm.m3u8
# Długość = liczba ramek AAC × 1024 / 22050 (ffprobe format=duration jest dla TS niedokładne).
dur() {
  local n; n="$(ffprobe -v error -count_packets -select_streams a:0 -show_entries stream=nb_read_packets -of csv=p=0 "$1" | head -1 | tr -d ' ,')"
  awk -v n="$n" 'BEGIN { printf "%.6f", n * 1024 / 22050 }'
}
printf '{ "silence60": %s, "silence1": %s }\n' "$(dur test/hls/silence60.ts)" "$(dur test/hls/silence1.ts)" > test/hls/segments.json
echo "OK: $(ls test/hls | wc -l | tr -d ' ') plików, $(du -sh test/hls | cut -f1)"
