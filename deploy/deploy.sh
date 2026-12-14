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
#   sudo deploy/deploy.sh --module timetable only these parts, the others stay as they
#                                            are (names: deploy.sh --status; comma-separated
#                                            or repeated; with --pull or --ref as above)
#   sudo deploy/deploy.sh --status           which state each part runs
#   sudo deploy/deploy.sh --check-only       only the health check
#   … --config <file>                        another instance (see setup.sh)
#   (--no-restart is setup.sh's, before the units exist)
set -euo pipefail
# The RA_… settings given in the environment, before lib.sh adds its defaults (see the pull below).
given_env=" $(compgen -e | grep '^RA_' | tr '\n' ' ' || true) "
# shellcheck source=deploy/lib.sh
. "$(dirname "$0")/lib.sh"

args=("$@")
parse_common "$@"
pull=0 restart=1 build=1 ref='' force=0 status=0 picked=()
set -- "${REST[@]+"${REST[@]}"}"
while [ $# -gt 0 ]; do
  case "$1" in
    --module|--modules) [ $# -ge 2 ] || die "--module needs a name"; picked+=("$2"); shift ;;
    --module=*|--modules=*) picked+=("${1#*=}") ;;
    --status) status=1 ;;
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

# The state of a deploy from before the parts were deployed one by one: one
# commit for all of them, the apps' core module under its plain name.
if [ ! -d "$RA_STATE/modules" ] && [ -f "$RA_STATE/commit" ]; then
  for n in $(module_names); do
    set_module_state "$n" "$(cat "$RA_STATE/commit")" "$(cat "$RA_STATE/ref" 2>/dev/null)" plain \
      "$(date -r "$RA_STATE/commit" '+%F %T')"
  done
  rm -f "$RA_STATE/commit" "$RA_STATE/ref"
fi

if [ "$status" = 1 ]; then
  printf '%-14s %-9s %-24s %s\n' part commit ref deployed
  for n in $(module_names); do
    c=$(module_state "$n" commit)
    printf '%-14s %-9s %-24s %s\n' "$n" "${c:0:7}" "$(module_state "$n" ref)" "$(module_state "$n" date)"
  done
  exit 0
fi

# Which parts: the ones named, else all of them.
declare -A want=()
if [ ${#picked[@]} -eq 0 ]; then
  for n in $(module_names); do want[$n]=1; done
else
  for p in "${picked[@]}"; do
    for n in ${p//,/ }; do
      name=$(resolve_module "$n") || die "no part $n — one of: $(module_names | tr '\n' ' ')"
      want[$name]=1
    done
  done
fi
wants() { [ -n "${want[$1]:-}" ]; }
# needs <what>: true when an app to be built needs it (MODULES in lib.sh).
needs() {
  local m
  for m in "${MODULES[@]}"; do
    wants "$(module_field "$m" 1)" || continue
    case ",$(module_field "$m" 4)," in *",$1,"*) return 0 ;; esac
  done
  return 1
}
apps=()
for m in "${MODULES[@]}"; do ! wants "$(module_field "$m" 1)" || apps+=("$m"); done
# Only the project server's deploy restarts the services: an app is files.
wants "$SERVER_MODULE" || restart=0

# drift <part> <its commit>: a warning when the app was built from a state whose
# project server differs from the one running (SERVER_PATHS in lib.sh).
drift() {
  local server
  server=$(module_state "$SERVER_MODULE" commit)
  [ -n "$server" ] && [ -n "$2" ] && [ "$2" != "$server" ] || return 0
  git cat-file -e "$server^{commit}" 2>/dev/null && git cat-file -e "$2^{commit}" 2>/dev/null || return 0
  git diff --quiet "$server" "$2" -- "${SERVER_PATHS[@]}" && return 0
  echo "WARNING: $1 is built from ${2:0:7}, the project server from ${server:0:7}, and the server changed" \
    "between them — deploy both: --module $1,$SERVER_MODULE" >&2
}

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
        script="$RA_REPO/deploy/deploy.sh"
        # Without the defaults the old lib.sh exported: kept, they would stand
        # for settings, and a default the pull changed would not be taken.
        for v in $(compgen -e | grep '^RA_' || true); do
          case "$given_env" in *" $v "*) ;; *) unset "$v" ;; esac
        done
        exec "$script" "${again[@]+"${again[@]}"}"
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

  if needs data; then
    step "Data (NTv2 grids, by version and SHA-256)"
    (cd apps/layout-tool && node tools/data.mjs)
  fi

  if needs pointcloud; then
    step "Point cloud module (crates/pointcloud-wasm)"
    # The point cloud import in Rust (decision 0005), which the Layout-Tool's
    # import worker bundles: the build needs it.
    node packages/pointcloud/scripts/wasm.mjs || die "the point cloud module did not build"
  fi

  core=none
  if [ ${#apps[@]} -gt 0 ]; then
    step "Core module (crates/)"
    # The core's Rust crates as one WebAssembly module (decision 0005), at the
    # site's root, where every page of the suite loads it from before it
    # renders (coreModuleUrl) — one file for the browser to keep, not one per
    # module —, and in packages/core/wasm/ for Node. Named by its content
    # (VITE_RA_CORE): an app built from an earlier state keeps the module it
    # was built with, beside a newer one's. Without it the suite deploys all
    # the same, and the apps built now run the core's JavaScript.
    if node packages/core/scripts/wasm.mjs apps/home/public/core-module; then
      core=$(sha256sum packages/core/wasm/rail_across_core.wasm | cut -c1-16)
    else
      echo "WARNING: no core module — the apps built now run the core's JavaScript" >&2
    fi
  fi

  if needs local; then
    step "Local version's server (crates/server-wasm)"
    # The project server's router as a WebAssembly module (decision 0028), beside
    # the start page, for the local version's service worker. SQLite is compiled
    # with it: clang is needed (setup.sh installs it). Without it the suite
    # deploys all the same, and the front page's local version cannot start.
    if ! node apps/home/scripts/local-server.mjs; then
      echo "WARNING: no server module for the local version — install clang (apt-get install clang)" >&2
    fi
  fi

  if needs sim; then
    step "Simulation module (sim/)"
    # OSRD's simulation core in Rust: built to WebAssembly with cargo (once) and
    # put beside the page of each app that runs trains — the Fahrplan-Editor, the
    # Kapazitäts-Sim, the Baubetriebs-Sim (decision 0014), the Layout-Tool's
    # physical figures (decision 0015), the Noise-Study-Tool (decision 0016).
    # Without it the suite deploys all the same, and the app says it is missing.
    for m in "${apps[@]}"; do
      case ",$(module_field "$m" 4)," in *,sim,*) ;; *) continue ;; esac
      app=$(module_field "$m" 2)
      if ! (cd "apps/$app" && node ../../packages/running-times/scripts/sim.mjs); then
        echo "WARNING: no simulation module — apps/$app cannot run trains" >&2
      fi
    done
  fi

  if needs crossover; then
    step "Crossover module (crossover/)"
    # The search of the Layout-Tool's extended switch connection in Rust, built
    # to WebAssembly with cargo and put beside its page. Without it the suite
    # deploys all the same, and the dialog says the module is missing.
    if ! (cd apps/layout-tool && node tools/crossover.mjs); then
      echo "WARNING: no crossover module — the extended switch connection cannot search" >&2
    fi
  fi

  if needs optimizer; then
    step "Optimizer module (optimizer/)"
    # The Layout-Tool's track optimizer in Rust (decision 0005): splicing,
    # reconnecting, optimizing, the alignment fit — built to WebAssembly and put
    # beside its page. Without it those dialogs say the module is missing.
    if ! (cd apps/layout-tool && node tools/optimizer.mjs); then
      echo "WARNING: no optimizer module — splicing and optimizing cannot compute" >&2
    fi
  fi

  if wants "$SERVER_MODULE"; then
    step "Project server (crates/server)"
    # The project server in Rust (decision 0005): the service, the cloud jobs
    # and the command line, one binary, run by the service user.
    "$RA_CARGO" build --release -p rail-across-server || die "the project server did not build"
    as_user test -x "$RA_SERVER_BIN" || die "$RA_USER cannot run $RA_SERVER_BIN — make the checkout readable (chmod -R a+rX)"
  fi

  commit=$(git rev-parse HEAD)
  deployed=${ref:-$(git rev-parse --abbrev-ref HEAD)}
  if [ ${#apps[@]} -gt 0 ]; then
    # Every app built beside the site directory first, and only then synced
    # into it: an app that does not build leaves the site as it was, the
    # directory itself stays (a Caddy in a container may have it
    # bind-mounted), and the site is never half empty while vite writes.
    out=$(mktemp -d "$RA_REPO/.tmp-build-XXXX")
    trap 'rm -rf "${out:?}"' EXIT
    for m in "${apps[@]}"; do
      name=$(module_field "$m" 1) app=$(module_field "$m" 2)
      step "Build: $name (apps/$app)"
      (cd "apps/$app" && VITE_RA_CORE=$core npx vite build --outDir "$out/$name" --emptyOutDir)
      # A copy of the core's module its public/ still has (a dev server's): the page loads the root's.
      rm -rf "${out:?}/${name:?}/core-module"
      printf '{"module":"%s","commit":"%s","ref":"%s","core":"%s","built":"%s"}\n' \
        "$name" "$commit" "$deployed" "$core" "$(date -u +%FT%TZ)" > "$out/$name/version.json"
    done

    step "Into the site"
    # The core's module first, under its name, so that no page asks for one
    # that is not there yet.
    if [ "$core" != none ]; then
      install -D -m 0644 packages/core/wasm/rail_across_core.wasm "$RA_SITE_DIR/core-module/rail_across_core-$core.wasm"
    fi
    # The start page at the root leaves the apps' paths and the core's modules alone.
    keep=(--exclude /core-module)
    for m in "${MODULES[@]}"; do
      for p in $(module_field "$m" 3 | tr , ' '); do [ "$p" = . ] || keep+=(--exclude "/$p"); done
    done
    # The built, hashed files of before stay a while (RA_ASSET_DAYS): a page
    # opened before the deploy loads parts of itself later — and a browser
    # may have kept a page that names them. The new build's files are written
    # now; what no build has written for that long goes.
    protect=(--filter 'P /assets/***')
    prune_assets() {
      [ -d "$1/assets" ] && find "$1/assets" -type f -mtime +"$RA_ASSET_DAYS" -delete
      return 0
    }
    for m in "${apps[@]}"; do
      name=$(module_field "$m" 1) first=''
      for p in $(module_field "$m" 3 | tr , ' '); do
        if [ "$p" = . ]; then
          rsync -a --delete "${keep[@]}" "${protect[@]}" "$out/$name/" "$RA_SITE_DIR/"
          prune_assets "$RA_SITE_DIR"
        elif [ -z "$first" ]; then
          first=$p
          [ -L "$RA_SITE_DIR/$p" ] && rm -f "$RA_SITE_DIR/$p"
          mkdir -p "$RA_SITE_DIR/$p"
          rsync -a --delete "${protect[@]}" "$out/$name/" "$RA_SITE_DIR/$p/"
          prune_assets "$RA_SITE_DIR/$p"
        else
          # A further address of the same build (the Layout-Tool's /civil/):
          # a link to the first, not a copy — one set of files, which a
          # browser keeps once. Its files are named relative to the page.
          [ -d "$RA_SITE_DIR/$p" ] && [ ! -L "$RA_SITE_DIR/$p" ] && rm -rf "${RA_SITE_DIR:?}/${p:?}"
          ln -sfn "$first" "$RA_SITE_DIR/$p"
        fi
      done
      set_module_state "$name" "$commit" "$deployed" "$core"
      echo "$name: ${commit:0:7} ($deployed)"
    done
    # The core's modules no app names any more.
    declare -A named=()
    for m in "${MODULES[@]}"; do
      c=$(module_state "$(module_field "$m" 1)" core)
      case "$c" in
        plain) named[rail_across_core.wasm]=1 ;;
        none|'') ;;
        *) named[rail_across_core-$c.wasm]=1 ;;
      esac
    done
    for f in "$RA_SITE_DIR"/core-module/*.wasm; do
      [ -e "$f" ] || continue
      [ -n "${named[$(basename "$f")]:-}" ] || { rm -f "$f"; echo "core module $(basename "$f") removed"; }
    done
    chmod -R a+rX "$RA_SITE_DIR"
  fi
  if wants "$SERVER_MODULE"; then
    set_module_state "$SERVER_MODULE" "$commit" "$deployed" ''
  fi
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

if [ "$build" = 1 ]; then
  for n in $(module_names); do
    [ "$n" != "$SERVER_MODULE" ] || continue
    if wants "$SERVER_MODULE" || wants "$n"; then drift "$n" "$(module_state "$n" commit)"; fi
  done
fi
