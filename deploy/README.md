# Betrieb

Rail-Across-Suite läuft auf **einem** Server: die Startseite der Suite, die Apps der Module, der Projektserver
mit der einen Anmeldung für alle, die Dienste der Module. Alles dafür liegt hier: eine Konfigurationsdatei, ein
paar Skripte und die Vorlagen für systemd und Caddy. Dienste: `rail-across-server`,
`rail-across-cloudjobs` und die tägliche Sicherung — je Instanz, siehe *Mehrere Instanzen*.

| Datei | |
|---|---|
| `rail-across.env.example` | Konfiguration, kommt nach `/etc/rail-across/rail-across.env` |
| `setup.sh` | einmalige Einrichtung (darf wiederholt werden) |
| `deploy.sh` | nach jedem Update: Abhängigkeiten, Build, Sicherung der DB, Neustart, Health-Check — alles oder einzelne Teile (`--module`) |
| `release.sh` | gibt einen Stand für die Produktion frei: Tag `prod-JJJJ-MM-TT`, nur bei grüner CI |
| `monitor.sh` | Überwachung aller Instanzen der Maschine (Timer `rail-across-monitor.timer`) |
| `templates/` | systemd-Units, Caddy-Site; `@RA_…@` wird aus der Konfiguration gefüllt |

## Aufbau

```
Internet ─▶ Caddy (TLS, Let's Encrypt)
             ├─ /sign-in/    die Anmeldeseite (apps/home)           ┐ statisch, aus dist/ (RA_SITE_DIR);
             ├─ /welcome/    die öffentliche Startseite (apps/home) │ ohne Sitzung antwortet an jeder
             ├─ /            die Startseite der Suite (apps/home)   │ Adresse die Anmeldeseite, an der
             ├─ /layout/     das Layout-Tool (apps/layout-tool)     ┘ Wurzel die öffentliche Startseite
             ├─ /local/*     die lokale Version: derselbe Build, offen; ihr Projektserver läuft als
             │               WebAssembly im Service Worker des Browsers (Entscheidung 0028)
             └─ /api/*       rail-across-server     Rust (crates/server): Anmeldung, Nutzer, Projekte, Variants,
                                                     Revisionen (infra-data-1.0), Punktwolken, MDB, DGM1; SQLite

rail-across-cloudjobs (ohne Port): bereitet hochgeladene Punktwolken auf und rechnet lange Läufe darauf
```

**Anmeldung vor der Suite.** Ohne Sitzung öffnet nichts: Caddy fragt für jede Seite den Projektserver
(`forward_auth` gegen `/api/me`), und ohne Sitzung antwortet an derselben Adresse die Anmeldeseite der Suite
(`sign-in/` aus `apps/home`); nach dem Anmelden lädt sie die Seite neu, die nun kommt. Eine Datenabfrage ohne
Sitzung bekommt 401. Offen sind nur die Anmeldeseite, die öffentliche Startseite (`/welcome/`, ohne Sitzung
auch an der Wurzel), die gehashten Build-Dateien (`/assets/*`, `/layout/assets/*`), das Core-Modul
(`/core-module/`, einmal an der Wurzel für alle Module), das Logo, die NTv2-Gitter,
`layout/share.html`, der Einstieg der Freigabelinks der 3D-Ansicht für Leute ohne Konto, und die lokale
Version unter `/local/` ([Entscheidung 0028](../docs/decisions/0028-front-page-and-local-version.md)): Caddy
gibt dort die Dateien der Seite ohne `/local` aus; eine Seite, die ohne Service Worker (ohne Header
`X-RA-Local`) gefragt wird, bekommt `local-start.html`, das ihn einrichtet. Ihr Projektserver
(`local-server.wasm`, aus `crates/server-wasm`) übersetzt SQLite mit — dafür braucht `deploy.sh` clang, das
`setup.sh` mitinstalliert. `deploy.sh` schreibt die Caddy-Site aus der Vorlage neu und lädt Caddy neu, wenn
sie sich geändert hat. Die Sitzung (Cookie `ra_session`) gilt für alle Module. Passwort, Abmelden und
die Nutzerverwaltung mit den Rechten der Module liegen auf der Startseite (`#/password`, `#/admin`).
Jede Antwort trägt HSTS (ein Jahr, ohne Subdomains), `X-Content-Type-Options: nosniff`,
`X-Frame-Options: SAMEORIGIN` und `Referrer-Policy: strict-origin-when-cross-origin`: keine Seite der Suite
lässt sich in eine fremde Seite einbetten.

Der Projektserver hört nur auf `RA_BIND` (Standard `127.0.0.1`), nie öffentlich; nur Caddy erreicht ihn.

Gerechnet wird im Browser: die Laufzeitsimulation (`sim/`), die Suche der erweiterten Weichenverbindung
(`crossover/`) und der Optimierer (`optimizer/`: Zusammenfügen, Neu verbinden, Optimieren, Achse aus Punkten)
sind Rust, als WebAssembly neben die Seiten gelegt ([Entscheidung 0005](../docs/decisions/0005-rust-computes-javascript-shows.md)).
`deploy.sh` baut sie mit cargo (Ziel `wasm32-unknown-unknown`), dazu den Projektserver: ein Rust-Programm
(`crates/server`, [Entscheidung 0005](../docs/decisions/0005-rust-computes-javascript-shows.md)) für Dienst, Punktwolken-Aufträge und
Kommandozeile, `target/release/rail-across-server`; Node braucht nur noch der Build. Der Projektserver liest für das Layout-Tool die
DGM1-Kacheln der Länder (`RA_TERRAIN_CACHE`) und wandelt Access-Dateien mit `mdb-export` um.

## Neuer Server

Voraussetzungen: Debian 12 oder Ubuntu 22.04/24.04, root, ein DNS-Eintrag für den Hostnamen auf diesen Server,
Ports 80 und 443 frei.

```bash
git clone https://github.com/Serigalan/rail-across-suite.git /opt/rail-across-suite
mkdir -p /etc/rail-across
cp /opt/rail-across-suite/deploy/rail-across.env.example /etc/rail-across/rail-across.env
$EDITOR /etc/rail-across/rail-across.env       # mindestens RA_DOMAIN
/opt/rail-across-suite/deploy/setup.sh
```

Die NTv2-Gitter sind nicht im Repository: `setup.sh` und `deploy.sh` holen sie mit `node tools/data.mjs` des
Layout-Tools (Version und SHA-256 in `apps/layout-tool/data.json`). Die Km-Linien gibt es nur für Tests und
den eigenen Betrieb; wer sie hat, legt sie nach `apps/layout-tool/tiles/`.

`setup.sh` installiert Node 22 (NodeSource, für den Build), Rust (rustup, für root), `mdbtools` und Caddy, legt den Dienstnutzer
`rail-across` und `/var/lib/rail-across` an, kopiert die NTv2-Gitter dorthin, wo PROJ sie findet, baut die Site,
richtet die systemd-Units und
die Caddy-Site ein und legt den ersten Admin an. Dessen Startpasswort steht danach in
`/var/lib/rail-across/admin-start-password.txt`; es wird bei der ersten Anmeldung auf der Startseite geändert,
und das nächste `deploy.sh` löscht die Datei dann. Weitere Nutzer legt ein Admin in der Nutzerverwaltung der Startseite an.

## Update

```bash
cd /opt/rail-across-suite && deploy/deploy.sh --pull
```

Hat `--pull` etwas geholt, startet sich `deploy.sh` mit den geholten Skripten neu: `lib.sh` und die Vorlagen
können Einstellungen nennen, die die schon gelesenen nicht kennen. Installiert die npm-Abhängigkeiten nur, wenn
sich `package-lock.json` geändert hat, baut die Rust-Module, baut jede App neben `dist/` und gleicht sie erst dann
hinein ab, wenn alle gebaut sind (die Seite ist während des Builds nie leer, und eine App, die nicht baut, lässt
die Seite, wie sie war): je Modul seine App unter seinem Pfad (`MODULES` in `lib.sh`), die Startseite an die
Wurzel. Danach eine Kopie der Datenbank (`backups/rail-across-JJJJ-MM-TT-predeploy-HHMMSS.sqlite`), Neustart der
Dienste, Prüfung von `/api/health` und `/health`. Nur prüfen: `deploy/deploy.sh --check-only`.

### Einzelne Teile

Jeder Teil der Suite lässt sich für sich deployen ([Entscheidung 0003](../docs/decisions/0003-one-suite-one-server.md),
Punkt 8); die anderen bleiben, wie sie sind:

```bash
deploy/deploy.sh --pull --module timetable             # nur die Fahrplan-Sim (Test)
deploy/deploy.sh --pull --module timetable,capacity    # mehrere, auch --module … --module …
deploy/deploy.sh --ref prod-JJJJ-MM-TT --module layout # Produktion: ein Teil aus einem freigegebenen Tag
deploy/deploy.sh --status                              # welcher Teil welchen Stand hat
```

| Teil | App | Pfad |
|---|---|---|
| `home` | `apps/home` | `/` (Startseite, Anmeldung, öffentliche Startseite, lokale Version) |
| `layout` | `apps/layout-tool` | `/layout/`, `/civil/` |
| `signalling` | `apps/signalling-tool` | `/signalling/` |
| `catenary` | `apps/catenary-tool` | `/catenary/` |
| `noise` | `apps/noise-tool` | `/noise/` |
| `simulation` | `apps/simulation-tool` | `/simulation/` |
| `vehicles` | `apps/vehicle-editor` | `/vehicles/` |
| `timetable` | `apps/timetable-editor` | `/timetable/` |
| `capacity` | `apps/capacity-sim` | `/capacity/` |
| `construction` | `apps/construction-sim` | `/construction/` |
| `server` | `crates/server` | `/api/` — Projektserver, systemd-Units, Caddy-Site |

Statt des Namens geht auch das Verzeichnis der App (`timetable-editor`). Gebaut wird nur, was die genannten Teile
brauchen (die Simulation nur neben deren Seiten, Gitter, Punktwolken-, Weichen- und Optimierer-Modul nur für das
Layout-Tool). Eine App ist nur Dateien: ohne `server` wird nichts neu gestartet und keine Sitzung unterbrochen.
Der Checkout steht danach auf dem neuen Stand; die anderen Teile laufen weiter mit dem, aus dem sie gebaut wurden,
bis sie selbst deployt werden — auch der Projektserver, dessen Programm nur `--module server` (oder ein Deploy
ohne `--module`) neu baut.

Den Stand jedes Teils hält `$RA_DATA/.deploy-state/modules/<Teil>` fest (Commit, Ref, Core-Modul, Zeit), jede App
auch neben ihrer Seite in `version.json`. Das Core-Modul, das jede Seite von der Wurzel lädt, liegt unter seinem
Inhalt: `core-module/rail_across_core-<SHA-256, 16 Zeichen>.wasm`, der Name steht beim Build in der Seite
(`VITE_RA_CORE`). Eine App aus einem älteren Stand behält so ihr Modul neben dem einer neueren; was keine App mehr
nennt, löscht der nächste Deploy.

**Verträglichkeit.** Alle Apps sprechen mit dem einen Projektserver. Er muss beantworten, was eine ältere App
fragt; eine App, die Neues vom Server braucht, geht mit ihm zusammen (`--module timetable,server`). `deploy.sh`
warnt, wenn eine App und der laufende Server aus Ständen gebaut sind, zwischen denen sich der Server
(`crates/server`, `server/migrations`) geändert hat.

Nach einer Änderung an der Konfiguration oder an `templates/`: `setup.sh` erneut ausführen.

npm 11 führt Installationsskripte nur aus, wenn `allowScripts` in der `package.json` an der Wurzel sie erlaubt;
der Build braucht das von esbuild.

## Mehrere Instanzen: Test und Produktion

Auf einer Maschine laufen beliebig viele Instanzen nebeneinander, jede mit eigener Konfiguration, eigenem
Checkout, Nutzer, Daten, Ports und Units. `RA_INSTANCE` gibt ihr den Namen: `RA_INSTANCE=test` → Units
`rail-across-test-server` …, Nutzer `rail-across-test`, Daten `/var/lib/rail-across-test`. Ohne Namen gelten die
einfachen Namen. Alle Skripte nehmen die Konfiguration mit `--config <datei>`. `setup.sh` bricht ab, wenn eine
Unit des gewünschten Namens zu einem anderen Checkout gehört oder eine andere Instanz schon dieselbe Datenbank
oder dieselben Ports benutzt. Liegt der Checkout unter einem geschlossenen Verzeichnis (`/root`), gibt
`setup.sh` dem Dienstnutzer per ACL nur das Durchgangsrecht.

**Release-Weg.** Eine Instanz mit `RA_TRACK=main` (Test) zieht mit `--pull` jeden Stand des ausgecheckten
Zweigs. Eine mit `RA_TRACK=tags` (Produktion) nimmt nur Tags `prod-…`: `deploy/release.sh` legt den nächsten
freien Tag `prod-JJJJ-MM-TT` an und pusht ihn, nur wenn die CI für den Commit grün ist; auf der Produktion dann
`deploy.sh --config … --ref prod-JJJJ-MM-TT` (alles) oder mit `--module …` nur einzelne Teile daraus. Das Repository ist privat: Die Abfrage der CI braucht ein Token, das
die Actions lesen darf (GitHub, *Fine-grained token*, nur dieses Repository, *Actions: Read-only*), in
`RA_GITHUB_TOKEN` oder in `/etc/rail-across/github-token` (nur für root lesbar). **Zurück**: `deploy.sh --config … --ref <voriger Tag>` (auch nur für einen Teil, `--module …`) —
Migrationen laufen nur vorwärts, hat der neue Stand das Schema geändert, vorher die Sicherung zurückspielen.

## Auf dieser Maschine

Zwei Instanzen: die Produktion seit 2026-12-08 unter `https://railacross.de/`, die Entwicklung seit 2026-12-11
unter `https://dev.railacross.de/`. Seit 2026-12-11 nimmt die Produktion nur freigegebene Stände (`RA_TRACK=tags`):
jeder Stand von `main` kommt zuerst auf die Entwicklung, `deploy/release.sh` gibt ihn frei, dann
`cd /opt/rail-across-suite && ./deploy/deploy.sh --ref prod-JJJJ-MM-TT`.

| | Produktion | Entwicklung |
|---|---|---|
| Konfiguration | `/etc/rail-across/rail-across.env` | `/etc/rail-across/rail-across-dev.env` |
| Checkout | `/opt/rail-across-suite` (Tags `prod-…`) | `/opt/rail-across-suite-dev` (folgt `main`) |
| Units, Nutzer | `rail-across-*`, `rail-across` | `rail-across-dev-*`, `rail-across-dev` |
| Port (an 127.0.0.1) | 8789 (Projektserver) | 8790 (Projektserver) |
| Daten | `/var/lib/rail-across` | `/var/lib/rail-across-dev` (eigene Datenbank, eigene Nutzer) |
| Site | `/opt/rail-across-suite/dist` | `/opt/rail-across-suite-dev/dist` |

Update der Entwicklung: `cd /opt/rail-across-suite-dev && ./deploy/deploy.sh --config /etc/rail-across/rail-across-dev.env --pull`.
Nur ein Teil, etwa die Fahrplan-Sim: auf der Entwicklung `… --pull --module timetable`, auf der Produktion
`./deploy/deploy.sh --ref prod-JJJJ-MM-TT --module timetable`. Welcher Teil welchen Stand hat: `… --status`.

**Caddy** ist der des Systems (`RA_CADDY=system`): `setup.sh` schreibt je Instanz eine Site nach
`/etc/caddy/conf.d/` (`rail-across.caddy`, `rail-across-dev.caddy`), die `/etc/caddy/Caddyfile` importiert.

## Daten und Sicherung

| Was | Wo (Standard) |
|---|---|
| Datenbank | `/var/lib/rail-across/rail-across.sqlite` (SQLite, WAL) |
| tägliche Kopie 03:30 | `/var/lib/rail-across/backups/rail-across-JJJJ-MM-TT.sqlite`, 30 Tage |
| heruntergeladene Sicherungen | `/var/lib/rail-across/.downloads/`, je eine Stunde, dann löscht der nächste Download sie |
| Gelände-Kacheln (Cache) | `/var/lib/rail-across/terrain-cache` |
| NTv2-Gitter für PROJ | `/var/lib/rail-across/share/proj/` |
| Punktwolken | `/var/lib/rail-across/clouds/<Projekt>/<Wolke>/` (`RA_CLOUDS`), **nicht** in der täglichen Kopie |
| OSRD-Netze für *Fahrzeit rechnen* | `/var/lib/rail-across/osrd/<Name>.json` (`RA_OSRD`): RailJSON-Dateien, von Hand hineingelegt, lesbar für den Dienstnutzer; **nicht** in der täglichen Kopie |

Dazu vor jedem Neustart durch `deploy.sh` eine Kopie `rail-across-JJJJ-MM-TT-predeploy-HHMMSS.sqlite`. Gesichert
wird nur auf dieser Maschine; eine Kopie für anderswo lädt ein Admin in der Nutzerverwaltung der Startseite
herunter (*Sicherung herunterladen*, `GET /api/admin/backup`): die Datenbank, in dem Moment gezogen, ohne die
Punktwolken — die bringt ein Projekt mit, das mit seinen Punktwolken gespeichert wird. Wiederherstellen: `systemctl stop rail-across-server rail-across-cloudjobs`,
Sicherung über `rail-across.sqlite` kopieren (`-wal`/`-shm` daneben löschen, Eigentümer der Dienstnutzer),
wieder starten.

Admin von Hand anlegen:
`RA_SERVER_DB=/var/lib/rail-across/rail-across.sqlite runuser -u rail-across -- /opt/rail-across-suite/target/release/rail-across-server create-admin <login> [Name]`

## Überwachung

`deploy/monitor.sh <rail-across.env> …` prüft je Instanz: laufen die Dienste und der Sicherungs-Timer,
antwortet der Projektserver, antwortet `https://<domain>/api/health` von außen, ist das Zertifikat
noch mindestens 14 Tage gültig, sind mindestens 20 GB frei. Eingerichtet mit
`deploy/monitor.sh --install /etc/rail-across/rail-across.env` läuft es alle 5 Minuten
(`rail-across-monitor.timer`, Skript nach `/usr/local/lib/rail-across/` kopiert — nach Änderungen `--install`
wiederholen). Ein Fehler macht `rail-across-monitor.service` *failed*. Benachrichtigen kann es, sobald in der
Unit `RA_MONITOR_NOTIFY` steht (ein Befehl, der die Befunde auf stdin bekommt).

## Punktwolken

Eine hochgeladene Wolke liegt in `clouds/<Projekt>/<Wolke>/`: die Rohdatei, bis sie aufbereitet ist
(`raw.part`), die Kacheln der fünf Detailstufen (`tiles-L0.bin` … `tiles-L4.bin`) und ihre Indizes. Hochgeladen
wird in Stücken von 8 MB über `rail-across-server`, aufbereitet von `rail-across-cloudjobs` — höchstens
`RA_CLOUDJOBS_PARALLEL` Aufträge zugleich, je in einem eigenen Thread; daneben die langen Läufe (Lichtraum,
Schienenverfolgung), höchstens `RA_CLOUDRUNS_PARALLEL`. Je Projekt höchstens 25 GB; vor jedem Hochladen prüft
der Server diese Quote und den freien Platz. Die tägliche Kopie enthält nur die Datenbank; wer Wolken sichern
will, kopiert `clouds/` gesondert. Was die Detailstufen sind:
[pointCloud](../apps/layout-tool/docs/modules/pointCloud.md).

## Lokale Entwicklung

Die Startseite (`apps/home`) und das Layout-Tool (`apps/layout-tool`) leiten mit `npm run dev` `/api` an
`OLT_API_TARGET` (Standard `http://127.0.0.1:8787`) weiter, wie Caddy im Betrieb. Der Projektserver lokal:

```bash
RA_SERVER_INSECURE_COOKIE=1 RA_SERVER_DB=/tmp/rail-across.sqlite cargo run --release -p rail-across-server -- serve
```

Ohne Caddy davor gibt es keine Sperre: angemeldet wird lokal mit der Anmeldeseite der Startseite
(`apps/home`, `npm run dev`, dann `/sign-in/`); das Layout-Tool allein sagt, dass die Anmeldung dort liegt.
