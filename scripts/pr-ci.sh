#!/usr/bin/env bash
# One clean hosted runner. The repository runner owns discovery and execution.
set -euo pipefail
set -C # Never truncate an existing evidence file.
umask 022
root="${RUNNER_TEMP:?}/sentinel-ci"
proof="$root/proof"
clean=(env -i PATH="$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin"
  HOME="$root/home" TMPDIR="$root/tmp" LANG=C.UTF-8 TZ=America/Sao_Paulo)
stage=${1:?}
[[ $stage == distribution || $stage == prepare || $stage == suite ]] || exit 2
if [[ $stage == distribution ]]; then
  mkdir -m 700 "$root" "$proof" "$root/home" "$root/tmp"
fi

guard() {
  "${clean[@]}" node --input-type=module -e \
    'import {checkProof} from "./scripts/pr-report.mjs"; checkProof(process.argv[1])' "$proof"
}
guard
# Retire the previous stage archive before starting this stage.
rm -f "$root/proof.tar.gz"
finish() {
  local code=$?
  guard
  echo "$stage exit=$code" | tee -a "$proof/status" >&3
  if (( code != 0 )); then
    # Prefix output so test text cannot become a workflow command.
    tail -c 4096 "$proof/$stage.log" | sed 's/^/| /' >&3 || true
  fi
  # Bound the retained archive. Never report a truncated proof as success.
  local size
  size=$(du -sb "$proof" | cut -f1)
  if (( size > 33554432 )); then
    echo 'Evidence exceeded 32 MiB' >&3
    exit 1
  fi
  tar -czf - -C "$proof" . > "$root/proof.tar.gz"
  exit "$code"
}
trap finish EXIT
exec 3>&1
exec > "$proof/$stage.log" 2>&1
head=$(git rev-parse HEAD)
tree=$(git rev-parse 'HEAD^{tree}')
[[ $head == "$PR_HEAD" && $PR_HEAD =~ ^[a-f0-9]{40}$ && $PR_BASE =~ ^[a-f0-9]{40}$ ]]
check=(node scripts/qualify-offline.mjs check "$head" "$tree" "$proof")
case "$stage" in
  distribution)
    {
      echo "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/attempts/$GITHUB_RUN_ATTEMPT"
      echo "event=$GITHUB_EVENT_NAME/$PR_ACTION base=$PR_BASE head=$PR_HEAD eventSHA=$GITHUB_SHA"
      echo "checkout=PR-head tested=$head tree=$tree"
      uname -smr
      node --version
      npm --version
      git --version
      sha256sum package-lock.json agents/codex/package-lock.json scripts/test-catalog.json
    } | tee "$proof/identity" >&3
    git cat-file -e "$PR_BASE^{commit}"
    [[ $(git rev-parse --is-shallow-repository) == false ]]
    [[ $(node --version) == v24.24.0 && $(npm --version) == 11.21.3 ]]
    "${clean[@]}" node scripts/runner-contract.mjs check
    ;;
  prepare)
    "${clean[@]}" npm ci --ignore-scripts --no-audit --no-fund
    "${clean[@]}" npm ci --prefix agents/codex --ignore-scripts --no-audit --no-fund
    mkdir tmp # V13 requires an existing scratch parent in a cold checkout.
    "${clean[@]}" "${check[@]}" > "$proof/before.json"
    ;;
  suite)
    test -s "$proof/before.json"
    echo "Starting full PR-head suite at $(date -u +%FT%TZ)" >&3
    "${clean[@]}" SENTINEL_TEST_PROGRESS_REPORT="$proof/progress.jsonl" \
      SENTINEL_TEST_REPORT="$proof/report.json" node scripts/run-tests.mjs || {
        code=$?
        grep -F '"status":"failed' "$proof/suite.log" | head -c 4096 | sed 's/^/| /' >&3 || true
        exit "$code"
      }
    guard
    "${clean[@]}" "${check[@]}" > "$proof/after.json"
    "${clean[@]}" node scripts/pr-report.mjs "$proof" "$head" "$tree" > "$proof/counts.json"
    cat "$proof/counts.json" >&3
    ;;
esac
