#!/usr/bin/env bash
# Explicit opt-in. Only uniquely named QA resources are created/stopped; no host service edits.
set -Eeuo pipefail
[[ "${BOT_BREAK_INSTALLER_E2E:-}" == 1 ]] || { echo 'Set BOT_BREAK_INSTALLER_E2E=1 to build/run disposable Docker QA containers.' >&2; exit 1; }
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
NAME="bb-installer-qa-$$"
STATE="$ROOT/artifacts/installer-e2e/$NAME"
mkdir -p "$STATE"
# Share the project's existing Git objects; never clone/copy object stores for QA.
ln -s "$(git rev-parse --absolute-git-dir)" "$STATE/source.git"
PORT="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')"
cleanup() {
  local result=$? container worktree
  trap - EXIT INT TERM
  set +e
  while read -r container; do
    [[ -n "$container" ]] || continue
    [[ "$(docker inspect --format '{{index .Config.Labels "org.botbreak.state"}}' "$container")" == "$STATE" ]] || continue
    docker rm -f "$container" >/dev/null
  done < <(docker ps -aq --filter "label=org.botbreak.state=$STATE")
  for worktree in "$STATE"/builds/*; do
    [[ -d "$worktree" ]] || continue
    git worktree remove "$worktree"
  done
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
printf 'BOT_BREAK_QA_CANARY=alpha\n' > "$STATE/server.env"
bash install.sh install --yes --name "$NAME" --state-dir "$STATE" --port "$PORT"
ORIGINAL="$(docker inspect --format '{{.Id}}' "$NAME")"
curl -fsS "http://127.0.0.1:$PORT/health" > "$STATE/install-health.json"
BOT_BREAK_RELEASE_URL="http://127.0.0.1:$PORT" BOT_BREAK_RELEASE_OUTPUT="$STATE/browser" \
  BOT_BREAK_RELEASE_PROFILE="$STATE/browser-profile" BOT_BREAK_RELEASE_ARENA=tactical \
  BOT_BREAK_SHORT_SMOKE=1 node scripts/release-browser-check.mjs check
printf 'BOT_BREAK_QA_CANARY=beta\n' > "$STATE/server.env"
bash install.sh update --yes --name "$NAME" --state-dir "$STATE"
[[ "$(docker inspect --format '{{.Id}}' "$NAME")" != "$ORIGINAL" ]]
docker exec "$NAME" node -e 'if(process.env.BOT_BREAK_QA_CANARY !== "beta") process.exit(1)'
bash install.sh rollback --yes --name "$NAME" --state-dir "$STATE"
[[ "$(docker inspect --format '{{.Id}}' "$NAME")" == "$ORIGINAL" ]]
docker exec "$NAME" node -e 'if(process.env.BOT_BREAK_QA_CANARY !== "alpha") process.exit(1)'
# Deliberate failure confined to the new QA candidate, not the running QA game.
printf 'NODE_OPTIONS=--not-a-real-node-option\n' > "$STATE/server.env"
if bash install.sh update --yes --name "$NAME" --state-dir "$STATE"; then
  echo 'Expected invalid candidate to be rejected.' >&2; exit 1
fi
[[ "$(docker inspect --format '{{.Id}}' "$NAME")" == "$ORIGINAL" ]]
printf 'BOT_BREAK_QA_CANARY=beta\n' > "$STATE/server.env"
bash install.sh status --name "$NAME" --state-dir "$STATE"
curl -fsS "http://127.0.0.1:$PORT/health" > "$STATE/final-health.json"
echo 'PASS real install, browser party/shot/reload, update, rollback identity/config, failed-candidate isolation and status'
