---
version: 1
slug: "client-index-html"
primary_target: "client/index.html"
related_targets: []
---

## Scope

Whole app shell of Filebox (files.lkev.in): folder browser, file view (editor, log tail, media, PDF, binary), trash, settings. Visitor mode: Operate. One user, phone first, desktop second. Italian copy.

## Direction contract

THESIS: The server's file system read and fixed like a squared school notebook. One red margin divides what a thing is (icon, state, line number) from what it says (name, content); red pen marks only what is not saved yet. Refuses the Drive/Finder default (white canvas, blue folder tiles, everything at equal weight) and its hacker-terminal opposite.

OWN-WORLD: Cool paper white, 22px cyan-grey squares visible only in the margin column, Bic-blue ink filling the header band as one whole region, red margin rule at 44px, red pen for unsaved, conflict and destructive, green pen for strings and success, violet copy-pencil for numbers. Archivo for UI (condensed widths for metadata), JetBrains Mono for paths and code. Rows snap to three squares (66px), code to one square per line (22px). Dark: blue-black notebook cover with the same inks lifted.

STORY: Open from the home screen, land in the last folder, see what changed last and what is heavy, fix a file and save it with a tick, or read a log from its end, without leaving the phone.

FIRST VIEWPORT: Phone 390: blue band with back, folder title, overflow; mono path with tappable segments under it; filter and sort row on the margin; 66px rows (type icon in the margin, name plus size, date, permissions right of the rule, exact-proportion weight bar at the right edge); bottom bar Carica, Nuovo, Seleziona. Desktop: places sidebar, list, file pane side by side. Signature interaction: on save, each red-pen mark redraws itself as a ticked check, then the ink settles to blue.

FORM: Quaderno, position 3 on the ordered list of 7; Metropolitana and Standard ship as user-selectable skins over the same structure, by user decision. seed: none (unavailable)

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Decisions

- Three skins, selectable in Impostazioni, stored server-side so phone and desktop agree; default Quaderno. Each skin has light and dark, automatic by default.
- Controls, navigation and layout are shared across skins; skins change palette, type, density and the signature move only.

## Unresolved

- Per-folder bookmarks beyond the default places, full-text search inside files, chmod editing.
