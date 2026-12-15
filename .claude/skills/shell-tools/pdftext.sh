#!/bin/sh
# shellcheck disable=SC2016  # the sh -c bodies expand in their own shell
# Refresh a text copy of every PDF in this repository for rg, then print the copies' folder.
set -e
top=$(git rev-parse --show-toplevel)
cache=node_modules/.cache/pdftext
if ! git -C "$top" check-ignore -q node_modules/.cache; then
    echo "$top/$cache is not git-ignored; ignore node_modules/.cache first." >&2
    exit 1
fi
if ! command -v pdftotext >/dev/null 2>&1; then
    echo 'pdftotext is required: brew install poppler or apt install poppler-utils.' >&2
    exit 1
fi
cd "$top"
mkdir -p "$cache"

# Drop the copy of a PDF that no longer exists, then the folders left empty.
find "$cache" -type f -name '*.txt' -exec sh -c '
    cache=$1; shift
    for txt do pdf=${txt#"$cache"/}; [ -f "${pdf%.txt}" ] || rm -f "$txt"; done
' sh "$cache" {} +
find "$cache" -mindepth 1 -depth -type d -empty -delete

# Extract each new or changed PDF; a broken one gets an empty copy so it is not retried.
git ls-files -z --cached --others --exclude-standard -- '*.pdf' '*.PDF' |
    xargs -0 -P "$(getconf _NPROCESSORS_ONLN)" -n 32 sh -c '
        cache=$1; shift
        for pdf do
            txt=$cache/$pdf.txt
            [ -f "$pdf" ] || continue
            [ -f "$txt" ] && [ ! "./$pdf" -nt "$txt" ] && continue
            mkdir -p "${txt%/*}"
            pdftotext -q -enc UTF-8 "./$pdf" "$txt" || : > "$txt"
        done
    ' sh "$cache"

echo "$top/$cache"
