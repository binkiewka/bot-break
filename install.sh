#!/usr/bin/env bash
# BOT BREAK installer. No sudo, daemon installation, proxy edits or firewall changes.
set -Eeuo pipefail
umask 077
REPOSITORY='https://github.com/binkiewka/bot-break.git'
# Tested application revision; --ref opts into another revision (resolved once before build).
DEFAULT_REF='cc78ecac59e1af264b4f306a95b58624f2033958'
ACTION=install NAME=bot-break BIND=127.0.0.1 PORT=8788 PUBLIC_URL='' REF="$DEFAULT_REF"
STATE='' YES=0 CONFIG_FLAGS=0 TIMEOUT=60
LOCKED=0 SWITCHING=0 BACKUP='' NEXT='' PREFLIGHT='' PREFLIGHT_ID=''
ID="$(date -u +%Y%m%d%H%M%S)-$$"
help() {
  cat <<'HELP'
Usage: bash install.sh [install|update|rollback|status] [options]
  --yes                 Explicit unattended confirmation (required without a TTY)
  --name NAME           Container/installation name (default: bot-break)
  --state-dir PATH      Persistent source/config directory (default: user data directory)
  --bind IPv4           Published interface (default: 127.0.0.1; 0.0.0.0 exposes to network)
  --port PORT           Host port (default: 8788)
  --url https://HOST     Print your intended HTTPS URL; does not configure or verify TLS
  --ref REF             Application Git commit/tag/branch (default: tested pinned commit)
  --timeout SECONDS     Readiness timeout, 1–300 seconds (default: 60)
  --help                Show help, no changes

Requires Linux, Bash 4+, Git, Docker with a working local daemon, and GNU utilities.
Install/update build from GitHub source. No Node/pnpm install is needed on the host.
Updates/rollback reset active rooms. Existing non-installer containers are never adopted.
Run again with the same name/state directory. Edit server.env for optional voice settings.
HELP
}
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }
log() { printf '[bot-break] %s\n' "$*"; }
exists() { docker inspect "$1" >/dev/null 2>&1; }
label() { docker inspect --format "{{index .Config.Labels \"$2\"}}" "$1"; }
owned() {
  [[ "$(label "$1" org.botbreak.installer)" == v1 && "$(label "$1" org.botbreak.state)" == "$STATE" ]]
}
health() {
  local container="$1" deadline=$((SECONDS + TIMEOUT))
  while (( SECONDS < deadline )); do
    if [[ "$(docker inspect --format '{{.State.Running}}' "$container")" != true ]]; then return 1; fi
    # Check actual JSON and served SPA, not merely process state. No host-port dependency.
    if docker exec "$container" node -e '
      (async () => {
        const h = await fetch("http://127.0.0.1:8080/health", {signal: AbortSignal.timeout(1000)}); const j = await h.json();
        const p = await fetch("http://127.0.0.1:8080/display", {signal: AbortSignal.timeout(1000)}); const html = await p.text();
        if (!h.ok || j.ok !== true || !j.version || !j.cacheVersion || !p.ok || !html.includes("bot-break-cache-version")) process.exit(1);
      })().catch(() => process.exit(1));' >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  return 1
}
cleanup() {
  local result=$?
  trap - EXIT INT TERM
  set +e
  if (( SWITCHING )); then
    printf 'Deployment interrupted/failed; restoring previous container.\n' >&2
    if [[ -n "$BACKUP" ]] && exists "$BACKUP" && owned "$BACKUP"; then
      if exists "$NAME" && owned "$NAME"; then
        docker stop --timeout 10 "$NAME" >/dev/null
        docker rename "$NAME" "$NAME-failed-$ID" >/dev/null
        if [[ "$ACTION" == rollback ]]; then docker rename "$NAME-failed-$ID" "$NEXT" >/dev/null; fi
      fi
      if docker rename "$BACKUP" "$NAME" && docker start "$NAME" >/dev/null && health "$NAME"; then log 'Previous container restored and ready.'; else printf 'RESTORE FAILED: inspect the retained containers; do not delete them.\n' >&2; fi
    elif exists "$NAME" && owned "$NAME"; then
      docker start "$NAME" >/dev/null && health "$NAME"
    fi
  fi
  if [[ -n "$PREFLIGHT_ID" ]] && exists "$PREFLIGHT" && [[ "$(docker inspect --format '{{.Id}}' "$PREFLIGHT")" == "$PREFLIGHT_ID" ]]; then
    docker rm -f "$PREFLIGHT" >/dev/null
  fi
  if (( LOCKED )); then rmdir "$STATE/.lock"; fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if (( BASH_VERSINFO[0] < 4 )); then fail 'Bash 4 or newer is required.'; fi
if [[ $# -gt 0 && "$1" != --* ]]; then ACTION="$1"; shift; fi
while (( $# )); do
  case "$1" in
    --help|-h) help; exit 0 ;;
    --yes) YES=1; shift ;;
    --name|--state-dir|--bind|--port|--url|--ref|--timeout)
      [[ $# -ge 2 && -n "$2" ]] || fail "Missing value for $1"
      case "$1" in
        --name) NAME="$2" ;;
        --state-dir) STATE="$2" ;;
        --bind) BIND="$2"; CONFIG_FLAGS=1 ;;
        --port) PORT="$2"; CONFIG_FLAGS=1 ;;
        --url) PUBLIC_URL="$2"; CONFIG_FLAGS=1 ;;
        --ref) REF="$2" ;;
        --timeout) TIMEOUT="$2" ;;
      esac
      shift 2 ;;
    *) fail "Unknown option: $1" ;;
  esac
done
[[ "$ACTION" =~ ^(install|update|rollback|status)$ ]] || fail 'Expected install, update, rollback or status.'
[[ "$NAME" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$ ]] || fail 'Invalid container name.'
[[ "$REF" =~ ^[a-zA-Z0-9][a-zA-Z0-9_./-]{0,150}$ ]] || fail 'Invalid Git ref.'
if [[ ! "$TIMEOUT" =~ ^[1-9][0-9]{0,2}$ ]] || (( TIMEOUT > 300 )); then fail 'Timeout must be 1–300.'; fi
validate_config() {
  local octet
  if [[ ! "$PORT" =~ ^[1-9][0-9]{0,4}$ ]] || (( PORT > 65535 )); then fail 'Port must be 1–65535 (no leading zeroes).'; fi
  [[ "$BIND" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || fail 'Bind must be an IPv4 address.'
  local -a octets
  IFS=. read -r -a octets <<< "$BIND"
  for octet in "${octets[@]}"; do (( 10#$octet <= 255 )) || fail 'Invalid IPv4 octet.'; done
  [[ -z "$PUBLIC_URL" || "$PUBLIC_URL" =~ ^https://[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?(:[1-9][0-9]{0,4})?/?$ ]] || fail 'URL must be https://hostname[:port] with no credentials or path.'
}
validate_config
[[ "$(uname -s)" == Linux ]] || fail 'This installer supports Linux hosts. See deploy/README.md for other platforms.'
for cmd in docker git mkdir rmdir date cat mv realpath; do command -v "$cmd" >/dev/null || fail "Install prerequisite '$cmd' first (no automatic sudo)."; done
# Refuse failed daemon access rather than interpreting permission errors as a missing container.
docker info >/dev/null 2>&1 || fail 'Cannot access Docker daemon. Check Docker installation, selected context and your permissions.'
ENDPOINT="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
[[ "$ENDPOINT" == unix://* ]] || fail 'Use a local Docker daemon (Unix socket). Run this script on the deployment host, not through a remote Docker context.'
[[ -n "$STATE" ]] || STATE="${XDG_DATA_HOME:-${HOME:?HOME is required}/.local/share}/bot-break/$NAME"
[[ "$STATE" == /* && "$STATE" != *$'\n'* && "$STATE" != *$'\r'* ]] || fail 'State directory must be an absolute path without line breaks.'
# Resolve existing parents without creating anything before consent.
command -v realpath >/dev/null || fail "Install prerequisite 'realpath' first."
STATE="$(realpath -m -- "$STATE")"
[[ "$STATE" != / ]] || fail 'The filesystem root is not an installation state directory.'
if exists "$NAME"; then owned "$NAME" || fail "Container '$NAME' is not managed by this installer/state directory. Choose a different --name; no adoption or replacement."; fi
if [[ "$ACTION" == status ]]; then
  exists "$NAME" || fail "No installed container '$NAME'."
  docker inspect --format 'Container: {{.Name}} | Running: {{.State.Running}} | Image: {{.Image}}' "$NAME"
  health "$NAME" || fail 'Application readiness check failed.'
  log "Application ready. Source revision: $(label "$NAME" org.botbreak.revision)"
  exit 0
fi
if [[ "$ACTION" != install ]]; then
  exists "$NAME" || fail "No installed container '$NAME'; use install first."
  (( CONFIG_FLAGS == 0 )) || fail 'Update/rollback use saved settings. Do not pass --bind, --port or --url.'
fi
if [[ -e "$STATE/config" ]]; then
  [[ "$(cat "$STATE/config")" == v1 ]] || fail 'Unrecognized installer state version.'
  (( CONFIG_FLAGS == 0 )) || fail 'Existing installation settings are preserved; omit --bind, --port and --url.'
  [[ -f "$STATE/bind" && -f "$STATE/port" && -f "$STATE/url" && -f "$STATE/server.env" ]] || fail 'Incomplete installation state; inspect it before proceeding.'
  BIND="$(cat "$STATE/bind")"; PORT="$(cat "$STATE/port")"; PUBLIC_URL="$(cat "$STATE/url")"
  validate_config
elif exists "$NAME"; then fail 'Container exists but saved configuration is missing; refusing changes.'
elif [[ -e "$STATE/bind" || -e "$STATE/port" || -e "$STATE/url" ]]; then
  fail 'Unmarked/partial state files exist; inspect them first. They will not be overwritten.'
fi
if exists "$NAME"; then
  TOPOLOGY="$(docker inspect --format '{{len .Mounts}}|{{.HostConfig.NetworkMode}}|{{.Config.User}}|{{.HostConfig.Privileged}}|{{.HostConfig.RestartPolicy.Name}}' "$NAME")"
  [[ "$TOPOLOGY" == '0|bridge|node|false|unless-stopped' || "$TOPOLOGY" == '0|default|node|false|unless-stopped' ]] || fail 'Container topology differs from this installer (mounts/network/user/privileges/restart). Manage the custom deployment explicitly.'
fi
if (( ! YES )); then
  [[ -t 0 ]] || fail 'Non-interactive invocation requires explicit --yes. Run --help to review options.'
  if [[ "$ACTION" == install && ! -e "$STATE/config" ]]; then
    read -r -p "Bind IPv4 [$BIND] (0.0.0.0 exposes to network): " answer || fail 'Cancelled (EOF).'; BIND="${answer:-$BIND}"
    read -r -p "Host port [$PORT]: " answer || fail 'Cancelled (EOF).'; PORT="${answer:-$PORT}"
    read -r -p 'Intended HTTPS URL [skip; configure proxy separately]: ' PUBLIC_URL || fail 'Cancelled (EOF).'
    validate_config
  fi
fi
printf 'Action: %s | Container: %s | Bind: %s:%s | State: %s\n' "$ACTION" "$NAME" "$BIND" "$PORT" "$STATE"
log 'No proxy/firewall/Docker installation changes. Replacing a container resets active rooms (including repeat installs).'
if (( ! YES )); then
  read -r -p 'Proceed? [y/N] ' answer || fail 'Cancelled (EOF).'
  [[ "$answer" == y || "$answer" == Y || "$answer" == yes ]] || { log 'Cancelled; no changes.'; exit 0; }
fi
mkdir -p "$STATE"
mkdir "$STATE/.lock" 2>/dev/null || fail "Installation is locked ($STATE/.lock). If interrupted by SIGKILL, inspect containers before manually clearing this lock."
LOCKED=1
if [[ ! -e "$STATE/config" ]]; then
  printf '%s\n' "$BIND" > "$STATE/bind"; printf '%s\n' "$PORT" > "$STATE/port"; printf '%s\n' "$PUBLIC_URL" > "$STATE/url"
  [[ -e "$STATE/server.env" ]] || printf '# Optional voice settings: TURN_URL, TURN_USERNAME, TURN_CREDENTIAL\n' > "$STATE/server.env"
  printf 'v1\n' > "$STATE/config"
fi
if [[ "$ACTION" == rollback ]]; then
  [[ -f "$STATE/previous" ]] || fail 'No previous deployment is recorded.'
  NEXT="$(cat "$STATE/previous")"
  [[ "$NEXT" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]+$ && "$NEXT" != "$NAME" ]] || fail 'Invalid rollback record.'
  if ! exists "$NEXT" || ! owned "$NEXT"; then fail 'Rollback container missing or not owned; inspect saved state.'; fi
else
  # Persistent shared Git objects; no scratch clones or source archive downloads.
  if [[ ! -d "$STATE/source.git" ]]; then
    git init --bare "$STATE/source.git" >/dev/null
    git --git-dir="$STATE/source.git" remote add origin "$REPOSITORY"
  fi
  [[ "$(git --git-dir="$STATE/source.git" remote get-url origin)" == "$REPOSITORY" ]] || fail 'Unexpected source remote; refusing to fetch.'
  git --git-dir="$STATE/source.git" fetch --depth 1 origin "$REF"
  SHA="$(git --git-dir="$STATE/source.git" rev-parse 'FETCH_HEAD^{commit}')"
  [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || fail 'Could not resolve an immutable source commit.'
  mkdir -p "$STATE/builds"
  WORKTREE="$STATE/builds/$SHA"
  if [[ ! -d "$WORKTREE" ]]; then git --git-dir="$STATE/source.git" worktree add --detach "$WORKTREE" "$SHA"; fi
  [[ "$(git -C "$WORKTREE" rev-parse HEAD)" == "$SHA" && -z "$(git -C "$WORKTREE" status --porcelain)" ]] || fail 'Source worktree modified; refusing to build it.'
  IMAGE="bot-break-installer:$SHA"
  docker build --label "org.botbreak.revision=$SHA" -f "$WORKTREE/deploy/Dockerfile" -t "$IMAGE" "$WORKTREE"
  NEXT="$NAME-candidate-$ID"
  common=(--network bridge --env-file "$STATE/server.env" -e NODE_ENV=production -e PORT=8080 -e HOST=0.0.0.0 --label org.botbreak.installer=v1 --label "org.botbreak.state=$STATE" --label "org.botbreak.revision=$SHA")
  # Test the built image before interrupting the current game. No published preflight port.
  PREFLIGHT="$NAME-preflight-$ID"
  PREFLIGHT_ID="$(docker create --name "$PREFLIGHT" "${common[@]}" "$IMAGE")"
  docker start "$PREFLIGHT" >/dev/null
  health "$PREFLIGHT" || fail 'Candidate readiness failed; existing installation left untouched.'
  docker rm -f "$PREFLIGHT" >/dev/null; PREFLIGHT_ID=''
  docker create --name "$NEXT" --restart unless-stopped -p "$BIND:$PORT:8080" "${common[@]}" "$IMAGE" >/dev/null
fi
# Failure/signal recovery retains both the displaced release and the failed candidate.
if exists "$NAME"; then
  BACKUP="$NAME-backup-$ID"
  SWITCHING=1
  docker stop --timeout 10 "$NAME" >/dev/null
  docker rename "$NAME" "$BACKUP"
else
  BACKUP=''
fi
docker rename "$NEXT" "$NAME"
docker start "$NAME" >/dev/null
health "$NAME" || fail 'Deployed application failed readiness.'
# Atomic state update while recovery is still armed. No secrets are stored here.
if [[ -n "$BACKUP" ]]; then printf '%s\n' "$BACKUP" > "$STATE/previous.new"; mv "$STATE/previous.new" "$STATE/previous"; fi
SWITCHING=0
log "Ready: http://$BIND:$PORT/display (direct HTTP; trackpad/mouse)"
if [[ "$BIND" == 0.0.0.0 ]]; then log 'All IPv4 interfaces are exposed; use your host address instead of 0.0.0.0.'; fi
if [[ -n "$PUBLIC_URL" ]]; then log "Intended public URL: ${PUBLIC_URL%/}/display — TLS/proxy delivery is not verified by this script."; fi
log 'Phone motion requires trusted HTTPS. Configure your reverse proxy separately.'
log "State/config: $STATE | Source: $(label "$NAME" org.botbreak.revision)"
if [[ -n "$BACKUP" ]]; then log "Previous container retained: $BACKUP"; fi
