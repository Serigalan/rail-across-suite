# Shared by setup.sh, deploy.sh, release.sh and monitor.sh: load the
# configuration of a Rail-Across-Suite instance and fill the defaults.
# shellcheck shell=bash

die() { echo "error: $*" >&2; exit 1; }
step() { printf '\n== %s\n' "$*"; }

# parse_common <args…>: take --config <file> out of the arguments (sets
# RA_CONFIG); the rest is left in REST for the script's own options.
parse_common() {
  REST=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --config) [ $# -ge 2 ] || die "--config needs a file"; RA_CONFIG=$2; shift 2 ;;
      --config=*) RA_CONFIG=${1#--config=}; shift ;;
      *) REST+=("$1"); shift ;;
    esac
  done
}

load_config() {
  RA_CONFIG=${RA_CONFIG:-/etc/rail-across/rail-across.env}
  [ -f "$RA_CONFIG" ] || die "no configuration at $RA_CONFIG (copy deploy/rail-across.env.example there)"
  RA_CONFIG=$(cd "$(dirname "$RA_CONFIG")" && pwd)/$(basename "$RA_CONFIG")
  set -a
  # shellcheck disable=SC1090
  . "$RA_CONFIG"
  set +a

  local here sfx
  # The scripts live in deploy/; the checkout is one up.
  here=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
  : "${RA_DOMAIN:?RA_DOMAIN must be set in $RA_CONFIG}"
  # Several instances on one machine (test and production): an instance name
  # puts its own prefix on the units, user and data directory. Empty is the
  # first instance with the plain names (rail-across-server, rail-across, /var/lib/rail-across).
  RA_INSTANCE=${RA_INSTANCE:-}
  case "$RA_INSTANCE" in *[!a-z0-9]*) die "RA_INSTANCE may only hold a-z and 0-9" ;; esac
  sfx=${RA_INSTANCE:+-$RA_INSTANCE}
  RA_UNIT_PREFIX=rail-across$sfx-
  RA_LABEL=${RA_INSTANCE:+ [$RA_INSTANCE]}
  RA_REPO=${RA_REPO:-$here}
  # The site: the suite's start page (apps/home) at the root, each module's
  # app under its paths (MODULES) — one directory, one address, one sign-in.
  RA_SITE_DIR=${RA_SITE_DIR:-$RA_REPO/dist}
  RA_USER=${RA_USER:-rail-across$sfx}
  RA_DATA=${RA_DATA:-/var/lib/rail-across$sfx}
  RA_DB=${RA_DB:-$RA_DATA/rail-across.sqlite}
  # The database's directory: its -wal and -shm files, and the admin's downloads beside it.
  RA_DB_DIR=$(dirname "$RA_DB")
  RA_BACKUPS=${RA_BACKUPS:-$RA_DATA/backups}
  RA_BACKUP_DAYS=${RA_BACKUP_DAYS:-30}
  # How long a build's hashed files stay in the site after a later build no longer has them [days].
  RA_ASSET_DAYS=${RA_ASSET_DAYS:-7}
  RA_TERRAIN_CACHE=${RA_TERRAIN_CACHE:-$RA_DATA/terrain-cache}
  RA_CLOUDS=${RA_CLOUDS:-$RA_DATA/clouds}
  RA_OSRD=${RA_OSRD:-$RA_DATA/osrd}
  RA_BIND=${RA_BIND:-127.0.0.1}
  RA_SERVER_PORT=${RA_SERVER_PORT:-8787}
  RA_SERVER_LOG=${RA_SERVER_LOG:-info}
  RA_CADDY=${RA_CADDY:-system}
  RA_UPSTREAM=${RA_UPSTREAM:-$RA_BIND}
  RA_SITE_ROOT=${RA_SITE_ROOT:-$RA_SITE_DIR}
  RA_TRUST_PROXY=${RA_TRUST_PROXY:-127.0.0.1,::1}
  if [ "$RA_CADDY" = system ]; then RA_CADDY_DIR=${RA_CADDY_DIR:-/etc/caddy/conf.d}
  else RA_CADDY_DIR=${RA_CADDY_DIR:-$RA_DATA}; fi
  RA_CADDY_SITE=$RA_CADDY_DIR/rail-across$sfx.caddy
  RA_CADDY_RELOAD=${RA_CADDY_RELOAD:-}
  RA_ADMIN_LOGIN=${RA_ADMIN_LOGIN:-admin}
  RA_CLOUDJOBS_PARALLEL=${RA_CLOUDJOBS_PARALLEL:-2}
  RA_CLOUDRUNS_PARALLEL=${RA_CLOUDRUNS_PARALLEL:-2}
  # Memory per service (systemd MemoryMax). The point cloud jobs: up to
  # RA_CLOUDJOBS_PARALLEL preparations and RA_CLOUDRUNS_PARALLEL long runs,
  # threads of one process — 3G holds two of each.
  RA_CLOUDJOBS_MEMORY=${RA_CLOUDJOBS_MEMORY:-3G}
  RA_SERVER_MEMORY=${RA_SERVER_MEMORY:-4G}
  # The Content-Security-Policy (templates/Caddyfile): `report` has the browser say in its console what the
  # policy would block, `enforce` blocks it.
  RA_CSP=${RA_CSP:-report}
  case "$RA_CSP" in
    report) RA_CSP_HEADER=Content-Security-Policy-Report-Only ;;
    enforce) RA_CSP_HEADER=Content-Security-Policy ;;
    *) die "RA_CSP must be report or enforce" ;;
  esac
  # What deploy.sh may put on this instance: "main" (git pull, the test
  # server) or "tags" (only prod-* tags with a green CI, production).
  RA_TRACK=${RA_TRACK:-main}
  RA_GITHUB_REPO=${RA_GITHUB_REPO:-Serigalan/rail-across-suite}
  # The project server in Rust (crates/server, decision 0005), built by
  # deploy.sh: the service, the cloud jobs and the command line are one binary.
  RA_CARGO=${RA_CARGO:-$(command -v cargo || echo "${HOME:-/root}/.cargo/bin/cargo")}
  RA_SERVER_BIN=${RA_SERVER_BIN:-$RA_REPO/target/release/rail-across-server}
  RA_STATE=$RA_DATA/.deploy-state
  export RA_DOMAIN RA_INSTANCE RA_UNIT_PREFIX RA_LABEL RA_REPO RA_SITE_DIR RA_USER RA_DATA RA_DB RA_DB_DIR \
    RA_BACKUPS RA_BACKUP_DAYS RA_ASSET_DAYS RA_TERRAIN_CACHE RA_CLOUDS RA_OSRD RA_BIND RA_SERVER_PORT \
    RA_SERVER_LOG RA_CADDY RA_UPSTREAM RA_SITE_ROOT RA_TRUST_PROXY \
    RA_CADDY_DIR RA_CADDY_SITE RA_CADDY_RELOAD RA_ADMIN_LOGIN \
    RA_CLOUDJOBS_PARALLEL RA_CLOUDRUNS_PARALLEL RA_CLOUDJOBS_MEMORY \
    RA_SERVER_MEMORY RA_CSP RA_CSP_HEADER RA_TRACK RA_GITHUB_REPO RA_CARGO RA_SERVER_BIN

  case "$RA_BIND" in 0.0.0.0|::|'') die "RA_BIND=$RA_BIND would put the services on every interface" ;; esac
  case "$RA_CADDY" in system|external) ;; *) die "RA_CADDY must be system or external" ;; esac
  case "$RA_TRACK" in main|tags) ;; *) die "RA_TRACK must be main or tags" ;; esac
}

# server_cli <command…>: the project server's command line (backup, user-count,
# create-admin) as the service user, on this instance's database.
server_cli() {
  (cd "$RA_REPO" && RA_SERVER_DB="$RA_DB" as_user "$RA_SERVER_BIN" "$@")
}

# The parts of the suite deploy.sh puts on an instance, each on its own
# (deploy.sh --module <name>,…; without it all of them): the start page, the
# modules' apps and the project server. An app is built into its paths of the
# site from the state the checkout has then, and keeps that state until it is
# deployed again — the other parts stay as they were.
#   "<name>:<app directory under apps/>:<paths of the site, . the root>:<what its build needs>"
# Needs: data (the NTv2 grids), pointcloud (its import module), sim, crossover
# and optimizer (the Rust modules beside the page), local (the local version's
# server). Every app gets the core's module.
# The Layout-Tool's app serves the Civil-Tool too (decision 0008): one build, two paths.
# shellcheck disable=SC2034,SC2054  # used by deploy.sh; the commas are the entries' own
MODULES=(
  home:home:.:local
  layout:layout-tool:layout,civil:data,pointcloud,sim,crossover,optimizer
  signalling:signalling-tool:signalling:
  catenary:catenary-tool:catenary:
  noise:noise-tool:noise:sim
  simulation:simulation-tool:simulation:
  vehicles:vehicle-editor:vehicles:
  timetable:timetable-editor:timetable:sim
  capacity:capacity-sim:capacity:sim
  construction:construction-sim:construction:sim
)
# The project server: its binary, the units, the Caddy site and the restart.
SERVER_MODULE=server
# What the project server is built from: a module built from a state that
# differs from the running server's here may ask it for what it does not know.
# shellcheck disable=SC2034  # used by deploy.sh
SERVER_PATHS=(crates/server server/migrations)

module_field() { echo "$1" | cut -d: -f"$2"; } # module_field <entry> <1–4>
module_names() { local m; for m in "${MODULES[@]}"; do echo "${m%%:*}"; done; echo "$SERVER_MODULE"; }

# module_state <name> <key>: what the last deploy of the module wrote (commit, ref, core, date).
module_state() { sed -n "s/^$2=//p" "$RA_STATE/modules/$1" 2>/dev/null; }
# resolve_module <name>: the module's name, given as it or as its app's directory (timetable-editor).
resolve_module() {
  local m
  [ "$1" != "$SERVER_MODULE" ] || { echo "$1"; return 0; }
  for m in "${MODULES[@]}"; do
    case "$1" in "$(module_field "$m" 1)"|"$(module_field "$m" 2)") module_field "$m" 1; return 0 ;; esac
  done
  return 1
}
# set_module_state <name> <commit> <ref> <core> [<date>]. core: the core module's
# hash the app was built with, "none" (built without one) or "plain" (built
# before the modules were deployed one by one, with the unhashed name).
set_module_state() {
  mkdir -p "$RA_STATE/modules"
  printf 'commit=%s\nref=%s\ncore=%s\ndate=%s\n' "$2" "$3" "$4" "${5:-$(date '+%F %T')}" > "$RA_STATE/modules/$1.tmp"
  mv "$RA_STATE/modules/$1.tmp" "$RA_STATE/modules/$1"
}

# The units of this instance, as installed (template rail-across-<x> → $RA_UNIT_PREFIX<x>).
# shellcheck disable=SC2034  # used by setup.sh
UNIT_TEMPLATES=(rail-across-server.service rail-across-cloudjobs.service rail-across-server-backup.service rail-across-server-backup.timer)
# Units of earlier versions, taken out by deploy.sh and setup.sh: the Python optimizer service (decision 0005).
# shellcheck disable=SC2034  # used by deploy.sh and setup.sh
RETIRED_UNITS=(rail-across-optimizer.service)
unit_name() { echo "$RA_UNIT_PREFIX${1#rail-across-}"; }
SERVICES=(server cloudjobs)
service_units() { local s; for s in "${SERVICES[@]}"; do echo "${RA_UNIT_PREFIX}$s.service"; done; }

# ci_green <commit>: true when GitHub's CI finished green for that commit. A
# private repository answers only with a token that may read its Actions:
# RA_GITHUB_TOKEN, or the file RA_GITHUB_TOKEN_FILE (default
# /etc/rail-across/github-token, root's alone). Without access it says so.
ci_green() {
  local token=${RA_GITHUB_TOKEN:-} file=${RA_GITHUB_TOKEN_FILE:-/etc/rail-across/github-token}
  [ -n "$token" ] || { [ -r "$file" ] && token=$(tr -d '[:space:]' < "$file"); }
  local auth=()
  [ -z "$token" ] || auth=(-H "Authorization: Bearer $token")
  curl -sS -w '\n%{http_code}' "${auth[@]+"${auth[@]}"}" -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/$RA_GITHUB_REPO/actions/runs?head_sha=$1&per_page=20" 2>/dev/null \
    | python3 -c 'import json, sys
body, _, status = sys.stdin.read().rpartition("\n")
if status != "200":
    sys.stderr.write("GitHub answers " + (status or "nothing") + " for the CI runs: a private repository needs a token "
                     "(RA_GITHUB_TOKEN or /etc/rail-across/github-token) that may read its Actions\n")
    sys.exit(1)
runs = json.loads(body).get("workflow_runs", [])
sys.exit(0 if any(r.get("conclusion") == "success" for r in runs) else 1)'
}

# render <template> <target>: replace every @RA_…@ in the template by the
# variable's value. Fails on a placeholder that has no value.
render() {
  python3 - "$1" "$2" <<'PY'
import os, re, sys
src, dst = sys.argv[1], sys.argv[2]
text = open(src, encoding="utf-8").read()
def sub(m):
    name = m.group(1)
    if name not in os.environ:
        sys.exit(f"{src}: no value for {name}")
    return os.environ[name]
out = re.sub(r"@(RA_[A-Z_]+)@", sub, text)
tmp = dst + ".tmp"
with open(tmp, "w", encoding="utf-8") as f:
    f.write(out)
os.replace(tmp, dst)
PY
}

# as_user <cmd…>: run a command as the service user (plain when that is us).
as_user() {
  if [ "$(id -un)" = "$RA_USER" ]; then "$@"; else runuser -u "$RA_USER" -- "$@"; fi
}

# changed <name> <file…>: true when the files differ from the last time this
# name was marked done (mark_done) — so deploy.sh reinstalls only what changed.
changed() {
  local name=$1; shift
  local sum
  sum=$(cat "$@" 2>/dev/null | sha256sum | cut -d' ' -f1)
  [ "$(cat "$RA_STATE/$name" 2>/dev/null)" != "$sum" ]
}
mark_done() {
  local name=$1; shift
  mkdir -p "$RA_STATE"
  cat "$@" 2>/dev/null | sha256sum | cut -d' ' -f1 > "$RA_STATE/$name"
}
