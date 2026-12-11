#!/usr/bin/env bash
# Rail-Across-Suite — bring a set-up server to the state of the checkout:
# dependencies where they changed, the build of the site (the start page and
# every module's app with its Rust modules), the systemd units, a copy of the
# database, a restart of the services and a health check.
#
#   sudo deploy/deploy.sh                    after git pull (or with --pull)
#   sudo deploy/deploy.sh --pull             git pull --ff-only first (RA_TRACK=main)
#   sudo deploy/deploy.sh --ref prod-…       check out that tag first (RA_TRACK=tags);
#                                            refused unless CI was green for it (--force)
#   sudo deploy/deploy.sh --check-only       only the health check
#   … --config <file>                        another instance (see setup.sh)
#   (--no-restart is setup.sh's, before the units exist)
set -euo pipefail
# shellcheck source=deploy/lib.sh
. "$(dirname "$0")/lib.sh"

args=("$@")
parse_common "$@"
pull=0 restart=1 build=1 ref='' force=0
set -- "${REST[@]+"${REST[@]}"}"
while [ $# -gt 0 ]; do
  case "$1" in
    --pull) pull=1 ;;
    --ref) [ $# -ge 2 ] || die "--ref needs a tag"; ref=$2; shift ;;
    --ref=*) ref=${1#--ref=} ;;
    --force) force=1 ;;
    --no-restart) restart=0 ;;
    --check-only) build=0 restart=0 ;;
    *) die "unknown option $1" ;;
  esac
  shift
done

load_config
cd "$RA_REPO"

health() {
  local name=$1 url=$2
  for _ in $(seq 1 30); do
    if curl -fs -o /dev/null "$url"; then echo "$name: ok"; return 0; fi
    sleep 1
  done
  echo "$name: no answer at $url" >&2
  return 1
}

if [ "$build" = 1 ]; then
  if [ "$RA_TRACK" = tags ]; then
    # Production: only a prod-* tag, accepted on the test server and green in CI.
    [ "$pull" = 0 ] || die "RA_TRACK=tags: no --pull here, deploy a tag with --ref"
    if [ -n "$ref" ]; then
      case "$ref" in prod-*) ;; *) die "--ref takes a prod-* tag, not $ref" ;; esac
      step "git fetch, check out $ref"
      git fetch -q --tags --force origin
      git rev-parse -q --verify "refs/tags/$ref" >/dev/null || die "no tag $ref on origin"
      sha=$(git rev-list -n1 "$ref")
      if [ "$force" = 1 ]; then
        echo "CI not checked (--force)"
      elif ci_green "$sha"; then
        echo "CI green for ${sha:0:7}"
      else
        die "no green CI run for $ref (${sha:0:7}) — wait for it, or --force"
      fi
      git -c advice.detachedHead=false checkout -q --detach "$ref"
    else
      # Without --ref only what is checked out, and only when it is a tag
      # (setup.sh's first build).
      ref=$(git describe --tags --exact-match --match 'prod-*' HEAD 2>/dev/null) \
        || die "RA_TRACK=tags: HEAD is not on a prod-* tag — deploy with --ref <tag>"
    fi
  else
    [ -z "$ref" ] || die "--ref is for RA_TRACK=tags; this instance follows main (--pull)"
    if [ "$pull" = 1 ]; then
      step "git pull"
      before=$(git rev-parse HEAD)
      git pull --ff-only
      # What the pull brought runs with its own scripts: lib.sh and the
      # templates may name settings the ones already read do not know.
      if [ "$(git rev-parse HEAD)" != "$before" ]; then
        again=()
        for a in "${args[@]}"; do [ "$a" = --pull ] || again+=("$a"); done
        exec "$RA_REPO/deploy/deploy.sh" "${again[@]+"${again[@]}"}"
      fi
    fi
  fi

  # One npm workspace: the app, the packages and the project server share
  # node_modules/ at the root (the build tools with them).
  if changed npm package-lock.json || [ ! -d node_modules ]; then
    step "npm ci (app, packages, project server)"
    npm ci --no-audit --no-fund
    mark_done npm package-lock.json
  fi

  step "Data (NTv2 grids, by version and SHA-256)"
  (cd apps/layout-tool && node tools/data.mjs)

  step "Point cloud module (crates/pointcloud-wasm)"
  # The point cloud import in Rust (decision 0005), which the Layout-Tool's
  # import worker bundles: the build needs it.
  node packages/pointcloud/scripts/wasm.mjs || die "the point cloud module did not build"

  step "Core module (crates/)"
  # The core's Rust crates as one WebAssembly module (decision 0005): beside
  # the start page, at the site's root, where every page of the suite loads it
  # from before it renders (coreModuleUrl) — one file for the browser to keep,
  # not one per module —, and in packages/core/wasm/ for the project server.
  # Without it the suite deploys all the same, and the core runs on its JavaScript.
  if ! node packages/core/scripts/wasm.mjs apps/home/public/core-module; then
    echo "WARNING: no core module — the suite runs the core's JavaScript" >&2
  fi

  step "Local version's server (crates/server-wasm)"
  # The project server's router as a WebAssembly module (decision 0028), beside
  # the start page, for the local version's service worker. SQLite is compiled
  # with it: clang is needed (setup.sh installs it). Without it the suite
  # deploys all the same, and the front page's local version cannot start.
  if ! node apps/home/scripts/local-server.mjs; then
    echo "WARNING: no server module for the local version — install clang (apt-get install clang)" >&2
  fi

  step "Simulation module (sim/)"
  # OSRD's simulation core in Rust: built to WebAssembly with cargo (once) and
  # put beside the page of the app that runs trains — the Fahrplan-Editor, which
  # computes a single train's running time too — and of the Kapazitäts-Sim.
  # Without it the suite deploys all the same, and the tool says the module is missing.
  if ! (cd apps/timetable-editor && node ../../packages/running-times/scripts/sim.mjs); then
    echo "WARNING: no simulation module — the Fahrplan-Editor cannot compute running times" >&2
  fi
  # The Kapazitäts-Sim runs the timetable's trains as the Fahrplan-Editor does.
  if ! (cd apps/capacity-sim && node ../../packages/running-times/scripts/sim.mjs); then
    echo "WARNING: no simulation module — the Kapazitäts-Sim cannot run trains" >&2
  fi
  # The Baubetriebs-Sim runs them in a construction scenario (decision 0014).
  if ! (cd apps/construction-sim && node ../../packages/running-times/scripts/sim.mjs); then
    echo "WARNING: no simulation module — the Baubetriebs-Sim cannot run trains" >&2
  fi
  # The Layout-Tool reads the physical figures with the trains' runs (decision 0015).
  if ! (cd apps/layout-tool && node ../../packages/running-times/scripts/sim.mjs); then
    echo "WARNING: no simulation module — the physical figures take the design speeds" >&2
  fi
  # The Noise-Study-Tool runs the trains of each direction to their speeds (decision 0016).
  if ! (cd apps/noise-tool && node ../../packages/running-times/scripts/sim.mjs); then
    echo "WARNING: no simulation module — the noise study takes the design speeds" >&2
  fi

  step "Crossover module (crossover/)"
  # The search of the Layout-Tool's extended switch connection in Rust, built
  # to WebAssembly with cargo and put beside its page. Without it the suite
  # deploys all the same, and the dialog says the module is missing.
  if ! (cd apps/layout-tool && node tools/crossover.mjs); then
    echo "WARNING: no crossover module — the extended switch connection cannot search" >&2
  fi

  step "Optimizer module (optimizer/)"
  # The Layout-Tool's track optimizer in Rust (decision 0005): splicing,
  # reconnecting, optimizing, the alignment fit — built to WebAssembly and put
  # beside its page. Without it those dialogs say the module is missing.
  if ! (cd apps/layout-tool && node tools/optimizer.mjs); then
    echo "WARNING: no optimizer module — splicing and optimizing cannot compute" >&2
  fi

  step "Project server (crates/server)"
  # The project server in Rust (decision 0005): the service, the cloud jobs
  # and the command line, one binary, run by the service user.
  "$RA_CARGO" build --release -p rail-across-server || die "the project server did not build"
  as_user test -x "$RA_SERVER_BIN" || die "$RA_USER cannot run $RA_SERVER_BIN — make the checkout readable (chmod -R a+rX)"

  step "Build"
  # Built beside the site directory and then synced into it: the directory
  # itself stays (a Caddy in a container may have it bind-mounted), and the
  # site is never half empty while vite writes. The start page at the root,
  # each module's app under its path, left alone by the start page's sync.
  out=$(mktemp -d "$RA_REPO/.tmp-build-XXXX")
  trap 'rm -rf "$out"' EXIT
  excludes=()
  declare -A built=()
  for m in "${MODULE_APPS[@]}"; do
    app=${m%%:*} path=${m#*:}
    if [ -n "${built[$app]:-}" ]; then
      # An app that serves a second tool (the Layout-Tool's as the Civil-Tool) is built once.
      rsync -a --delete "$out/${built[$app]}/" "$out/$path/"
    else
      (cd "apps/$app" && npx vite build --outDir "$out/$path" --emptyOutDir)
      # A copy of the core's module its public/ still has (a dev server's): the page loads the root's.
      rm -rf "$out/$path/core-module"
      built[$app]=$path
    fi
    mkdir -p "$RA_SITE_DIR/$path"
    rsync -a --delete "$out/$path/" "$RA_SITE_DIR/$path/"
    excludes+=(--exclude "/$path")
  done
  step "Build of the start page (apps/home)"
  (cd apps/home && npx vite build --outDir "$out/home" --emptyOutDir)
  rsync -a --delete "${excludes[@]}" "$out/home/" "$RA_SITE_DIR/"
  chmod -R a+rX "$RA_SITE_DIR"
  mkdir -p "$RA_STATE"
  git rev-parse HEAD > "$RA_STATE/commit"
  echo "${ref:-$(git rev-parse --abbrev-ref HEAD)}" > "$RA_STATE/ref"
fi

mapfile -t services < <(service_units)
if [ "$restart" = 1 ]; then
  # Migrations only go forward: a copy from just before the new code starts
  # is what a step back to the previous state needs. Same name pattern as the
  # daily copy, so the backup timer prunes it after RA_BACKUP_DAYS.
  if [ -f "$RA_DB" ]; then
    step "Database copy"
    copy="$RA_BACKUPS/rail-across-$(date +%F)-predeploy-$(date +%H%M%S).sqlite"
    server_cli backup "$copy"
  fi
  # The first admin's start password, written by setup.sh: gone once it has
  # been changed — it then opens nothing, and a password lying in a file is
  # one more thing to guard.
  pwfile="$RA_DATA/admin-start-password.txt"
  if [ -f "$pwfile" ] && [ -f "$RA_DB" ]; then
    login=$(sed -n 's/^login: //p' "$pwfile")
    changed=$(python3 - "$RA_DB" "$login" <<'PY'
import sqlite3, sys
db = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
row = db.execute("SELECT must_change_password FROM user WHERE login = ?", (sys.argv[2],)).fetchone()
print("yes" if row is not None and row[0] == 0 else "no")
PY
)
    if [ "$changed" = yes ]; then
      rm -f "$pwfile"
      echo "$pwfile removed: $login has changed the start password"
    fi
  fi
  # The units as the templates of this checkout have them — a service of an
  # earlier version taken out (the Python optimizer, decision 0005), the
  # environment of the others rendered again. Not before setup.sh made them.
  if [ -f "/etc/systemd/system/$(unit_name rail-across-server.service)" ]; then
    step "systemd units"
    for t in "${RETIRED_UNITS[@]}"; do
      u=$(unit_name "$t")
      if [ -f "/etc/systemd/system/$u" ]; then
        systemctl disable --now "$u" || true
        rm "/etc/systemd/system/$u"
        echo "$u retired"
      fi
    done
    for t in "${UNIT_TEMPLATES[@]}"; do
      render "deploy/templates/$t" "/etc/systemd/system/$(unit_name "$t")"
    done
    systemctl daemon-reload
    # A directory of the data a later version added (setup.sh makes it on a new instance).
    [ -d "$RA_OSRD" ] || install -d -m 0750 -o "$RA_USER" -g "$(id -gn "$RA_USER")" "$RA_OSRD"
  fi
  step "Restart"
  for u in "${services[@]}"; do
    if [ -f "/etc/systemd/system/$u" ]; then
      systemctl restart "$u"
    else
      echo "$u is not installed — run deploy/setup.sh once"
    fi
  done
  # The site block as the template of this checkout has it (the front page and
  # the local version came after setup.sh wrote it, decision 0028): a system
  # Caddy reloaded where it changed and validates, else the block before is kept.
  if [ "$RA_CADDY" = system ] && [ -f "$RA_CADDY_SITE" ]; then
    step "Caddy site"
    before="$RA_CADDY_SITE.before"
    cp "$RA_CADDY_SITE" "$before"
    render deploy/templates/Caddyfile "$RA_CADDY_SITE"
    if cmp -s "$RA_CADDY_SITE" "$before"; then
      echo "unchanged"
    elif caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile; then
      systemctl reload caddy
      echo "reloaded"
    else
      mv "$before" "$RA_CADDY_SITE"
      die "the new site block does not validate — the one before is kept"
    fi
    rm -f "$before"
  fi
fi

if [ "$build" = 0 ] || [ "$restart" = 1 ]; then
  step "Health"
  health "project server" "http://$RA_BIND:$RA_SERVER_PORT/api/health"
fi
