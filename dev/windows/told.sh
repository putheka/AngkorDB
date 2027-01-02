#!/bin/bash
# Run a command; when it fails, put its errors on the page of the GitHub run, where they can be read
# without signing in.   told.sh <title> <command...>
set -o pipefail
title=$1
shift
"$@" 2>&1 | tee told.log && exit 0
sed 's/\x1b\[[0-9;]*m//g' told.log |
  grep -A 7 -E "^error|panicked at|^test .*FAILED" | grep -v -E "^--$|RUST_BACKTRACE|^$" | head -150 |
  cut -c1-300 | awk '{ printf "%s%%0A", $0 }' | sed "s/^/::error title=$title::/"
exit 1
