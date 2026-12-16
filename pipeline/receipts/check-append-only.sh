#!/usr/bin/env bash
set -euo pipefail

check_receipts() {
  local changes
  changes=$(git diff --no-renames --name-status --diff-filter=a "$1" "$2" -- receipts/)
  if [[ -n "$changes" ]]; then
    printf 'Only additions to receipts/ are allowed:\n%s\n' "$changes" >&2
    exit 1
  fi
}

base="$1"
head="$2"
check_receipts "$base" "$head"
history=$(git rev-list --parents "$base..$head")
while read -r -a commit_and_parents; do
  for parent in "${commit_and_parents[@]:1}"; do
    check_receipts "$parent" "${commit_and_parents[0]}"
  done
done <<< "$history"
