#!/bin/bash
# Run a command; when it fails, put its errors on the page of the GitHub run, where they can be read
# without signing in. A note holds 4096 characters, so they are spread over several.
#   told.sh <title> <command...>
set -o pipefail
title=$1
shift
"$@" 2>&1 | tee told.log && exit 0
sed 's/\x1b\[[0-9;]*m//g' told.log | tr -d '\r' |
  grep -A 7 -E "^error|panicked at|^test .*FAILED" |
  grep -v -E "^--$|RUST_BACKTRACE|^$|\.\.\. ok$|^test result|^running|^ +Running|^failures:|^---- " |
  cut -c1-400 | awk -v title="$title" '
    { if (length(note) + length($0) > 3600) { print "::error title=" title "::" note; note = "" }
      note = note $0 "%0A" }
    END { if (note != "") print "::error title=" title "::" note }' | head -9
exit 1
