#!/usr/bin/env bash
# Składa stronę do GitHub Pages: main w katalogu głównym, każda inna gałąź w preview/<gałąź>/.
# Użycie: tools/build-site.sh [katalog_wyjściowy]   (domyślnie _site). Działa na macOS i Linuksie.
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:-_site}"
rm -rf "$out" && mkdir -p "$out"
main_ref="origin/main"; git rev-parse -q --verify "$main_ref" >/dev/null || main_ref="HEAD"
git archive "$main_ref" | tar -x -C "$out"
for ref in $(git for-each-ref --format='%(refname)' refs/remotes/origin); do
  b="${ref#refs/remotes/origin/}"
  case "$b" in main|HEAD) continue ;; esac
  d="$out/preview/${b//\//-}"
  mkdir -p "$d" && git archive "$ref" | tar -x -C "$d"
  echo "podgląd: preview/${b//\//-}/"
done
rm -rf "$out/.github" "$out/tests" "$out/tools"
