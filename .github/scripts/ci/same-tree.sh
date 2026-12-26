#!/usr/bin/env bash
# Prints same=true when GITHUB_SHA holds the tree that `check` passed on the merged PR.
# Anything else, a failed API call included, prints same=false and the job runs in full.
set -uo pipefail

api() { gh api "repos/$GITHUB_REPOSITORY/$1" --jq "$2"; }

same=false
if head=$(api "commits/$GITHUB_SHA/pulls" '[.[] | select(.merged_at != null)][0].head.sha // empty') &&
  [ -n "$head" ] &&
  main_tree=$(api "git/commits/$GITHUB_SHA" .tree.sha) &&
  head_tree=$(api "git/commits/$head" .tree.sha) &&
  [ "$main_tree" = "$head_tree" ] &&
  # A PR's check runs on its merge with main, which is the head's own tree only when the head holds all of main.
  before=$(api "git/commits/$GITHUB_SHA" '.parents[0].sha') &&
  behind=$(api "compare/$before...$head" .behind_by) &&
  [ "$behind" = 0 ] &&
  # A draft's skipped `check` sits next to the real one, so one success is enough and a skip is none.
  passed=$(api "commits/$head/check-runs?check_name=check&per_page=100" 'any(.check_runs[]; .conclusion == "success")') &&
  [ "$passed" = true ]; then
  same=true
fi
echo "same=$same"
