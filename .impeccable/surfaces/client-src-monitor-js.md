---
version: 1
slug: "client-src-monitor-js"
primary_target: "client/src/monitor.js"
related_targets: ["server/sys.js","client/styles/monitor.css"]
---

## Scope

Server page of Filebox (route /server, tabs Panoramica, CPU, RAM, Disco, Rete, Processi): live performance of the machine, plus services, containers and processes with terminate and restart actions. Visitor mode: Operate. One user, phone first, desktop second. Italian copy.

## Audience, job, constraints

- The owner-admin of the Oracle ARM server (4 cores, 24 GB, no swap, about 60 services and containers, about 320 processes). Opens it from the phone when something feels slow or broken; from the desk to watch.
- Jobs: is everything fine (glance); who is eating CPU or RAM (find the culprit); what happened in the last hour (a spike before opening); act (terminate an ubuntu process, restart, stop or start a container) and jump to the project's folder.
- Settled with the user: actions with confirmation and audit (ubuntu processes SIGTERM/SIGKILL; containers restart/stop/start; root services view-only, with the reason); history: the last hour, sampled in the background even with the page closed; lists: services and containers first, single processes one tap away; structure: tabs at the top (the user's own answer).
- Constraints: zero server dependencies (/proc, cgroup v2, docker socket); poll only while visible; nothing cached; works through Cloudflare.

## Direction contract

THESIS: The machine's vital signs written live into the same squared notebook as its files: tabs in the ink band, every chart and list on the margin, the newest sample as the pen tip. Refuses the Grafana wall of tiles and the htop terminal costume.

OWN-WORLD: Quaderno unchanged, Metropolitana and Standard as skins. Bic-blue band carrying the tab strip in the path's row; red margin rule and squares beside every chart and list; charts as 2px Bic-ink lines over a 10% ink wash on cool paper; traffic and disk I/O mirrored above and below one baseline in one ink; exact-proportion weight bars; red pen only for what crosses a limit or is being terminated. Archivo for every label, tabular figures in columns, JetBrains Mono only for paths, commands and image names.

STORY: Open Server from Luoghi, see in one screen that the server is fine or the red-pen line saying what is not, switch to RAM, find the container or process holding it, open it, restart or terminate it with one confirmation, or jump to its project folder.

FIRST VIEWPORT: Phone 390: blue band with back, "Server" and a pause action; tab strip inside the band (Panoramica, CPU, RAM, Disco, Rete, Processi), scrolling sideways, active tab underlined in white; status line on the margin (uptime left, live state right). Panoramica: any alert as a red-pen banner; four small multiples (CPU, RAM, Rete, Disco) of three squares each on one shared hour axis, icon in the margin, label and current value above each plot; then "Più pesanti", five 66px service rows with weight bars. Desktop: sidebar plus one wide page, no file pane. Signature interaction: each chart's last point is an ink pen tip that advances with every sample; a terminated process is struck through in red pen, the stroke drawing itself, until it is gone.

FORM: Tab strip, user-pinned (not on the ordered list of 7; the dealt hand was positions 7, 6, 5). seed:e561dc22feef56a7

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Decisions

- Lists re-sort live but hold their order while touched or while a sheet is open; Pausa freezes everything.
- CPU percentages are shares of the whole machine (100% = all 4 cores), in charts and lists alike.
- Kernel threads are hidden from Processi, with a count saying so.
- Stopping the container that serves the Google login (oauth2-proxy) is refused with the reason; restarting it is allowed with a warning.

## Unresolved

- Per-service history; container logs inside the item sheet.
