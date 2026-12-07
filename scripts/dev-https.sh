#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

USE_TUNNEL=0
for arg in "$@"; do
  case "$arg" in
    --tunnel)
      USE_TUNNEL=1
      ;;
    -h|--help)
      echo "Usage: $0 [--tunnel]"
      echo "  (default)  Run behind local Caddy HTTPS on LAN IP"
      echo "  --tunnel   Expose via cloudflared trusted HTTPS tunnel (best for Brave/Android/iOS)"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

for bin in node pnpm; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "Error: $bin is not installed or not on PATH." >&2
    exit 1
  fi
done

find_free_loopback_port() {
  node -e '
    const net = require("node:net");
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      console.log(s.address().port);
      s.close();
    });
  '
}

if [[ -z "${PORT:-}" ]]; then
  PORT="$(find_free_loopback_port)"
fi

echo "[bot-break] Building shared, web, and server..."
pnpm build

TMP_DIR="$(mktemp -d)"
SERVER_PID=""
PROXY_PID=""

cleanup() {
  if [[ -n "$PROXY_PID" ]]; then
    kill "$PROXY_PID" 2>/dev/null || true
  fi
  if [[ -n "$SERVER_PID" ]]; then
    kill "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

HOST=127.0.0.1 PORT="$PORT" node server/dist/index.js &
SERVER_PID=$!

# Wait for Node backend on loopback
backend_ready=0
for _ in $(seq 1 40); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "Error: Bot Break Node server exited prematurely." >&2
    exit 1
  fi
  if node -e '
    const http = require("node:http");
    const port = Number(process.argv[1]);
    const req = http.get(
      { host: "127.0.0.1", port, path: "/health", timeout: 1000 },
      (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => {
          try {
            const j = JSON.parse(body);
            process.exit(res.statusCode === 200 && j.ok === true ? 0 : 1);
          } catch {
            process.exit(1);
          }
        });
      }
    );
    req.on("error", () => process.exit(1));
    req.on("timeout", () => { req.destroy(); process.exit(1); });
  ' "$PORT" 2>/dev/null; then
    backend_ready=1
    break
  fi
  sleep 0.2
done

if [[ "$backend_ready" -ne 1 ]]; then
  echo "Error: Timed out waiting for http://127.0.0.1:${PORT}/health" >&2
  exit 1
fi

if [[ "$USE_TUNNEL" -eq 1 ]]; then
  if ! command -v cloudflared >/dev/null 2>&1; then
    echo "Error: cloudflared is not installed or not on PATH." >&2
    exit 1
  fi

  TUNNEL_LOG="${TMP_DIR}/cloudflared.log"
  cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:${PORT}" >"$TUNNEL_LOG" 2>&1 &
  PROXY_PID=$!

  TUNNEL_URL=""
  for _ in $(seq 1 100); do
    if ! kill -0 "$PROXY_PID" 2>/dev/null; then
      echo "Error: cloudflared exited prematurely. Log:" >&2
      cat "$TUNNEL_LOG" >&2
      exit 1
    fi
    TUNNEL_URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$TUNNEL_LOG" | head -n1 || true)"
    if [[ -n "$TUNNEL_URL" ]]; then
      break
    fi
    sleep 0.2
  done

  if [[ -z "$TUNNEL_URL" ]]; then
    echo "Error: Timed out waiting for cloudflared tunnel URL. Log:" >&2
    cat "$TUNNEL_LOG" >&2
    exit 1
  fi

  # Verify tunnel responds 200 on /health
  tunnel_ok=0
  for _ in $(seq 1 40); do
    if node -e '
      const https = require("node:https");
      const url = process.argv[1];
      const req = https.get(url + "/health", { timeout: 2000 }, (res) => {
        res.resume();
        process.exit(res.statusCode === 200 ? 0 : 1);
      });
      req.on("error", () => process.exit(1));
      req.on("timeout", () => { req.destroy(); process.exit(1); });
    ' "$TUNNEL_URL" 2>/dev/null; then
      tunnel_ok=1
      break
    fi
    sleep 0.3
  done

  if [[ "$tunnel_ok" -ne 1 ]]; then
    echo "Warning: Tunnel URL ${TUNNEL_URL} did not answer /health yet, printing anyway." >&2
  fi

  echo ""
  echo "=============================================================="
  echo "  BOT BREAK Trusted HTTPS Tunnel Ready (cloudflared)"
  echo "  (Backend loopback: 127.0.0.1:${PORT})"
  echo "=============================================================="
  echo "  PC/TV Display:"
  echo "    ${TUNNEL_URL}/display?debug=1"
  echo ""
  echo "  Phone Controller:"
  echo "    ${TUNNEL_URL}/controller"
  echo ""
  echo "  Trusted TLS certificate — no self-signed warnings on phones!"
  echo "=============================================================="
  echo ""

  wait "$SERVER_PID" "$PROXY_PID"
  exit 0
fi

for bin in caddy openssl; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "Error: $bin is not installed or not on PATH." >&2
    exit 1
  fi
done

detect_lan_ip() {
  local ip=""
  if command -v ip >/dev/null 2>&1; then
    ip="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}')"
  fi
  if [[ -z "$ip" ]]; then
    ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  fi
  if [[ -z "$ip" ]]; then
    ip="127.0.0.1"
  fi
  echo "$ip"
}

is_port_free() {
  local host="$1"
  local port="$2"
  node -e '
    const net = require("node:net");
    const host = process.argv[1];
    const port = Number(process.argv[2]);
    const s = net.createServer();
    s.once("error", () => process.exit(1));
    s.listen(port, host, () => s.close(() => process.exit(0)));
  ' "$host" "$port" >/dev/null 2>&1
}

LAN_IP="${LAN_IP:-$(detect_lan_ip)}"

HTTPS_PORT="${HTTPS_PORT:-8443}"
while ! is_port_free "0.0.0.0" "$HTTPS_PORT"; do
  HTTPS_PORT=$((HTTPS_PORT + 1))
done

CERT_FILE="${TMP_DIR}/cert.pem"
KEY_FILE="${TMP_DIR}/key.pem"
CADDYFILE="${TMP_DIR}/Caddyfile"

SAN_ENTRIES="IP:127.0.0.1,DNS:localhost"
if [[ "$LAN_IP" != "127.0.0.1" ]]; then
  SAN_ENTRIES="IP:${LAN_IP},${SAN_ENTRIES}"
fi

openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 7 \
  -subj "/CN=bot-break-dev" \
  -addext "subjectAltName=${SAN_ENTRIES}" \
  -keyout "$KEY_FILE" -out "$CERT_FILE" >/dev/null 2>&1

cat > "$CADDYFILE" <<EOF
{
  admin off
  auto_https off
}

https://${LAN_IP}:${HTTPS_PORT}, https://localhost:${HTTPS_PORT}, https://127.0.0.1:${HTTPS_PORT} {
  tls "${CERT_FILE}" "${KEY_FILE}"
  reverse_proxy 127.0.0.1:${PORT}
}
EOF

XDG_CONFIG_HOME="${TMP_DIR}/xdg_cfg" XDG_DATA_HOME="${TMP_DIR}/xdg_data" \
  caddy run --config "$CADDYFILE" --adapter caddyfile &
PROXY_PID=$!

ready=0
for _ in $(seq 1 50); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "Error: Bot Break Node server exited prematurely." >&2
    exit 1
  fi
  if ! kill -0 "$PROXY_PID" 2>/dev/null; then
    echo "Error: Caddy reverse proxy exited prematurely." >&2
    exit 1
  fi
  if node -e '
    const https = require("node:https");
    const port = Number(process.argv[1]);
    const req = https.get(
      { host: "127.0.0.1", port, path: "/health", rejectUnauthorized: false, timeout: 1000 },
      (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => {
          try {
            const j = JSON.parse(body);
            process.exit(res.statusCode === 200 && j.ok === true ? 0 : 1);
          } catch {
            process.exit(1);
          }
        });
      }
    );
    req.on("error", () => process.exit(1));
    req.on("timeout", () => { req.destroy(); process.exit(1); });
  ' "$HTTPS_PORT" 2>/dev/null; then
    ready=1
    break
  fi
  sleep 0.2
done

if [[ "$ready" -ne 1 ]]; then
  echo "Error: Timed out waiting for https://127.0.0.1:${HTTPS_PORT}/health" >&2
  exit 1
fi

echo ""
echo "=============================================================="
echo "  BOT BREAK LAN HTTPS Dev Server Ready"
echo "  (Backend loopback: 127.0.0.1:${PORT} -> Caddy :${HTTPS_PORT})"
echo "=============================================================="
echo "  PC/TV Display (open this so phone QR uses LAN IP):"
echo "    https://${LAN_IP}:${HTTPS_PORT}/display?debug=1"
echo ""
echo "  Local Browser Display:"
echo "    https://localhost:${HTTPS_PORT}/display?debug=1"
echo ""
echo "  Phone Controller:"
echo "    https://${LAN_IP}:${HTTPS_PORT}/controller"
echo ""
echo "  Tip: If Brave/Android blocks motion on a self-signed cert,"
echo "  run: ./scripts/dev-https.sh --tunnel"
echo "=============================================================="
echo ""

wait "$SERVER_PID" "$PROXY_PID"
