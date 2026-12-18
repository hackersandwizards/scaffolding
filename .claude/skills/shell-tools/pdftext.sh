#!/bin/sh
# shellcheck disable=SC2016  # the sh -c bodies expand in their own shell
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

find "$cache" -type f -name '*.txt' -exec sh -c '
    cache=$1; shift
    for txt do pdf=${txt#"$cache"/}; [ -f "${pdf%.txt}" ] || rm -f "$txt"; done
' sh "$cache" {} +
find "$cache" -mindepth 1 -depth \( -type f -name '.pdftext.??????' -mtime +0 -o -type d -empty -mmin +1 \) -delete

# Cache failed extractions as empty files so unchanged PDFs aren't retried.
git ls-files -z --cached --others --exclude-standard -- '*.pdf' '*.PDF' |
    xargs -0 -P "$(getconf _NPROCESSORS_ONLN)" -n 32 sh -ec '
        cache=$1; shift
        for pdf do
            txt=$cache/$pdf.txt
            [ -f "$pdf" ] || continue
            [ -f "$txt" ] && [ ! "./$pdf" -nt "$txt" ] && continue
            mkdir -p "${txt%/*}"
            tmp=$(mktemp "${txt%/*}/.pdftext.XXXXXX")
            pdftotext -q -enc UTF-8 "./$pdf" "$tmp" || {
                code=$?
                # An interruption stops the run; any other failure, a crash or an OOM kill included, is this PDF.
                if [ "$code" -gt 128 ]; then
                    case $(kill -l "$code") in
                        HUP | INT | QUIT | TERM) unlink "$tmp"; exit 255 ;;
                    esac
                fi
                : > "$tmp"
            }
            mv -f "$tmp" "$txt"
        done
    ' sh "$cache"

echo "$top/$cache"
