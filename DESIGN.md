---
name: Filebox
description: Private PWA to see and change the server's files from a phone or a desk; one structure, three selectable skins, Quaderno by default.
colors:
  bic-ink: "#1F45A8"
  bic-ink-deep: "#16358A"
  ink-wash: "#E6EDFA"
  cool-paper: "#FCFDFE"
  paper-shade: "#F2F6F9"
  square-line: "#D7E4EC"
  square-line-strong: "#B4C8D5"
  graphite: "#1B1F27"
  graphite-soft: "#3F4752"
  pencil: "#5F6875"
  margin-red: "#E2483D"
  red-pen: "#D3302A"
  correction-red: "#C62A22"
  green-pen: "#17784A"
  copy-pencil: "#6B3FA6"
  highlighter: "#FFE873"
  notebook-cover-night: "#0F1525"
  night-band: "#1E3C96"
  night-ink: "#8FB0FF"
  metro-station-red: "#E30613"
  metro-line-green: "#009B4E"
  metro-works-yellow: "#F7B500"
  metro-line-blue: "#0057A8"
  metro-line-lilac: "#8E4FA0"
  metro-enamel: "#FFFFFF"
  metro-tile: "#EEF0F3"
  metro-black: "#121212"
  standard-blue: "#0067D6"
  standard-folder: "#4FA0F5"
  standard-grouped: "#F2F2F7"
  standard-secondary: "#6C6C70"
typography:
  title:
    fontFamily: "Archivo Variable, Archivo, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 650
    lineHeight: 1.2
    letterSpacing: "-0.005em"
  body:
    fontFamily: "Archivo Variable, Archivo, system-ui, sans-serif"
    fontSize: "15.5px"
    fontWeight: 520
    lineHeight: "21px"
  label:
    fontFamily: "Archivo Variable, Archivo, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: "18px"
    fontFeature: "'tnum' 1"
  path:
    fontFamily: "JetBrains Mono Variable, JetBrains Mono, ui-monospace, monospace"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: "26px"
  code:
    fontFamily: "JetBrains Mono Variable, JetBrains Mono, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "22px"
  metro-station:
    fontFamily: "Arimo, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    letterSpacing: "0.04em"
  standard-large-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "30px"
    fontWeight: 700
    letterSpacing: "0.005em"
rounded:
  quaderno-sm: "6px"
  quaderno-md: "8px"
  metro-sm: "3px"
  metro-md: "4px"
  standard-sm: "8px"
  standard-md: "10px"
  sheet: "16px"
spacing:
  square: "22px"
  margin-column: "44px"
  row-quaderno: "66px"
  row-metro: "60px"
  row-standard: "62px"
  text-gap: "14px"
components:
  header-band:
    backgroundColor: "{colors.bic-ink}"
    textColor: "{colors.cool-paper}"
    typography: "{typography.title}"
    height: "48px"
  list-row:
    backgroundColor: "{colors.cool-paper}"
    textColor: "{colors.graphite}"
    typography: "{typography.body}"
    height: "{spacing.row-quaderno}"
  list-row-selected:
    backgroundColor: "{colors.ink-wash}"
  button-primary:
    backgroundColor: "{colors.bic-ink}"
    textColor: "{colors.cool-paper}"
    rounded: "{rounded.quaderno-sm}"
    padding: "0 16px"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.bic-ink-deep}"
  button-secondary:
    backgroundColor: "{colors.cool-paper}"
    textColor: "{colors.graphite}"
    rounded: "{rounded.quaderno-sm}"
    padding: "0 16px"
    height: "40px"
  button-danger:
    backgroundColor: "{colors.correction-red}"
    textColor: "{colors.cool-paper}"
    rounded: "{rounded.quaderno-sm}"
    padding: "0 16px"
    height: "40px"
  save-button:
    backgroundColor: "{colors.cool-paper}"
    textColor: "{colors.bic-ink-deep}"
    rounded: "{rounded.quaderno-sm}"
    padding: "0 12px 0 14px"
    height: "34px"
  toast:
    backgroundColor: "{colors.bic-ink}"
    textColor: "{colors.cool-paper}"
    rounded: "{rounded.quaderno-md}"
    padding: "10px 10px 10px 16px"
  metro-station-band:
    backgroundColor: "{colors.metro-station-red}"
    textColor: "{colors.metro-enamel}"
    typography: "{typography.metro-station}"
    height: "54px"
---

# Design System: Filebox

## Overview

**Creative North Star: "Il quaderno a quadretti"** (the squared school notebook)

Filebox shows the owner's server as it is, and the default skin reads it like the squared notebook every Italian student filled in: cool white paper, Bic-blue ink, a red margin ruled down the left of every page, and the teacher's red pen for what still needs attention. The margin is the system's spine: left of it lives what a thing *is* (type icon, selection square, line number, unsaved mark), right of it what it *says* (name, content). Squares appear only inside that margin column, never behind content, so the page stays a working surface and not a costume.

It is an Operate surface: the tool disappears into the task. Density is calm and phone-first (rows of three squares, code at one square per line), controls are the platform's standard ones, and expression is concentrated in four places: the ink band, the margin rule, the red pen, and the moment a save turns each red mark into a ticked check before the ink settles to blue.

Two alternate skins ride on exactly the same structure and controls, chosen in Impostazioni and stored on the server: **Metropolitana** (Bob Noorda's Milan metro wayfinding: the path is a line with stations, the folder is the station name on the red band, roots have line colours, open changes are yellow works-in-progress squares) and **Standard** (the iOS Files convention played straight). Every skin has a light and a dark mode, automatic by default.

**Key Characteristics:**
- One structure, three skins: skins change palette, type, density and one signature move, never layout, navigation or controls.
- The margin column (44px) and its red rule run through list, toolbar, status line, banners, log view and editor gutter.
- Red is reserved: red pen for unsaved, conflict and destructive; never decoration.
- Real data, exact numbers: sizes, dates and permissions in tabular figures; a weight bar drawn in exact proportion to the heaviest file in the folder.
- Phone first: 44px+ touch targets, bottom action bar, bottom sheets; desktop adds a places sidebar and a side-by-side file pane.

## Colors

A restrained notebook palette: one committed ink that fills whole regions, one reserved red, and pens for meaning.

### Primary
- **Bic Ink** (#1F45A8): the header band as one whole region, primary buttons, selected squares, icons in the margin, links, the weight bar, the caret. In dark mode the band deepens to **Night Band** (#1E3C96) and interactive ink lifts to **Night Ink** (#8FB0FF).
- **Bic Ink Deep** (#16358A): pressed and hover state of ink buttons; the label of the white save button on the band.
- **Ink Wash** (#E6EDFA): selection and hover tint on rows and menu items.

### Secondary
- **Margin Red** (#E2483D): the 1.5px margin rule only.
- **Red Pen** (#D3302A): unsaved marks in the list and the editor gutter, the change count on the save button, "2 modifiche da salvare".
- **Correction Red** (#C62A22): destructive actions and error text.

### Tertiary
- **Green Pen** (#17784A): strings in code, success.
- **Copy-Pencil Violet** (#6B3FA6): numbers and attributes in code, after the indelible copying pencil.
- **Highlighter** (#FFE873): filter and search matches, with Graphite text.

### Neutral
- **Cool Paper** (#FCFDFE): the page ground; never cream. **Paper Shade** (#F2F6F9): sidebar and banners.
- **Square Line** (#D7E4EC): the squares in the margin and every hairline separator. **Square Line Strong** (#B4C8D5): field and button borders.
- **Graphite** (#1B1F27): text. **Graphite Soft** (#3F4752): secondary text. **Pencil** (#5F6875): metadata, placeholders.
- **Notebook Cover Night** (#0F1525): the dark-mode ground, a blue-black notebook cover; squares become #1F2A44.

### Alternate skins
- **Metropolitana**: Enamel (#FFFFFF) and Tile (#EEF0F3) grounds, Metro Black (#121212) text and buttons, Station Red (#E30613) band; lines Green (#009B4E) for /home, Blue (#0057A8) for /etc, Yellow (#F7B500) for /var and works in progress, Lilac (#8E4FA0) for /usr, /opt, /srv, red for everything else.
- **Standard**: white or black ground, Grouped (#F2F2F7) fields, Secondary (#6C6C70) metadata, Standard Blue (#0067D6, a deeper iOS blue that passes 4.5:1) for actions, Folder (#4FA0F5) filled folders.

### Named Rules
**The Reserved Red Rule.** Red means "needs you": unsaved, conflicting, or about to be destroyed. It never decorates, and the margin rule is the only red that is always on screen.

**The Whole-Region Ink Rule.** Bic ink fills the header band edge to edge; it is a region, not an accent sprinkled on grey.

**The Squares-Stay-in-the-Margin Rule.** The 22px squares appear only in the margin column (and across the whole pane while files are being dropped). Content never sits on graph paper.

## Typography

**Display Font:** none; this is a working tool.
**Body Font:** Archivo (variable, self-hosted), with system-ui fallback.
**Label/Mono Font:** JetBrains Mono (variable, self-hosted) for paths, code and logs.

**Character:** a sturdy grotesque with a printed-stationery feel for everything you read, and a clean mono only where the content is code, paths or data. Metropolitana swaps in Arimo and Cousine (Helvetica-metric, the signage voice); Standard uses the system UI and system mono.

### Hierarchy
- **Title** (650, 18px, 1.2): header band titles. Metropolitana sets folders as 20px 700 uppercase station names with 0.04em tracking; Standard uses a 30px 700 large title.
- **Body** (520, 15.5px, 21px): list names; folders at 640.
- **Label** (400, 12.5px, 18px, tabular figures): metadata lines such as "10,8 kB · oggi 21:36 · sola lettura · root".
- **Path** (mono 400, 12.5px): the tappable path under the band.
- **Code** (mono 400, 13px, 22px): editor and log lines; user-adjustable 12 to 17px.

### Named Rules
**The Mono-Means-Data Rule.** Monospace appears only for code, paths and log lines, never as a "technical" costume for labels.

**The Tabular Figures Rule.** Every size, date and count that can line up uses tabular numerals.

## Layout

The app shell is a fixed-height grid; only lists, editors and pages scroll. Below 900px it is one pane, and an open file slides over the folder from the right. From 900px it is list (320 to 400px) plus file pane. From 1200px a 252px places sidebar is added on the left.

Every working area shares the margin column (44px) on its left; text starts 14px right of the rule. Rows snap to the squares: 66px in Quaderno (three squares, name plus metadata), 60px in Metropolitana, 62px in Standard. Code runs at 22px per line, one square each. The bottom action bar is 60px plus the safe-area inset; headers extend under the status bar in standalone mode.

Headers share one DOM arranged three ways by grid areas: Quaderno puts back, title and actions in the band with the mono path beneath; Metropolitana puts the station line above the red band; Standard puts the back button with the parent's name above a large title and hides the path.

## Elevation & Depth

Flat by default: depth comes from the ink band, the margin and hairlines, not shadows. Shadows exist only on things that float above the page, always with an offset and a soft blur, tinted from the ink in light mode and black in dark mode.

### Shadow Vocabulary
- **Sheet lift** (`box-shadow: 0 -8px 40px var(--shadow)`): bottom sheets on phones.
- **Dialog lift** (`box-shadow: 0 18px 60px var(--shadow)`): centred dialogs from 640px.
- **Toast lift** (`box-shadow: 0 8px 28px var(--shadow)`): snackbars.
- **Segment lift** (`box-shadow: 0 1px 2px var(--shadow)`): the selected option of a segmented control.

### Named Rules
**The Paper Stays Flat Rule.** Nothing on the page itself casts a shadow; only sheets, dialogs, toasts and floating buttons do.

## Shapes

Gently rounded and quiet. Quaderno uses 8px for buttons and sheet menus and 6px for fields, with selection checkboxes drawn as 2px-radius squares, literally a quadretto. Metropolitana is nearly square (4px and 3px), with round station dots and square works-in-progress marks. Standard uses the iOS 10px and 8px corners and round selection checks. Bottom sheets open with 16px top corners. Lines are 1px hairlines; the margin rule is the only 1.5px line.

## Components

### Buttons
- **Shape:** gently rounded (6px in Quaderno), minimum 40px tall, 15px semibold labels.
- **Primary:** Bic Ink fill with Cool Paper text; hover and press go to Bic Ink Deep with a 0.98 press scale.
- **Secondary:** paper fill with a Square Line Strong border; hover darkens the border to Pencil.
- **Danger:** Correction Red fill, used only inside confirmations for permanent deletion and emptying the trash.
- **Ghost:** ink text on transparent, ink-wash on hover.

### Header band and save button
- The band carries back, title and actions; actions are 44px icon buttons.
- The save button is a white chip on the band with the change count in a Red Pen badge; disabled at 55% when there is nothing to save.

### List rows
- Margin column: type icon in ink (Metropolitana: a station dot, filled in the root's line colour for folders; Standard: filled blue folders), a red-pen dot for unsaved drafts, a lock or link badge.
- Content: name in Body, metadata in Label; folders show item counts.
- Right edge: the exact-proportion weight bar (Quaderno), the size (Metropolitana), a chevron for folders (Standard).
- Long press or right click opens the item's actions; selection mode turns the icon into a square checkbox.

### Fields
- The filter sits on the margin row: search icon in the margin, borderless 16px input (no iOS zoom). Metropolitana uses a tile field and Standard a rounded grey search field.
- Focus is a 2px ring in the skin's focus colour.

### Navigation
- Phone: a bottom action bar (Luoghi, Carica, Nuovo, Seleziona; in selection mode Sposta, Copia, Scarica, Cestino, Altro) and a Luoghi sheet with bookmarks, recent files, trash and settings.
- Desktop: the places sidebar with Preferiti, Aperti di recente, Cestino, Impostazioni.
- Moving or copying uses a "paste here" bar: pick the items, browse to the destination, tap «Sposta qui».

### Editor gutter (signature)
- The gutter is the margin: squares behind line numbers, the red rule at its right edge.
- Changed lines, from a real line diff against the last saved version, get a red-pen stroke and a red line number.
- On save each stroke fades as a tick draws itself in red over 340ms and settles to ink, then the marks clear. Metropolitana turns its yellow squares green and fades them; Standard fades its blue bars.

### Banners and status line
- The status line under the header reads "2 modifiche da salvare" in Red Pen on the left and facts ("JavaScript · UTF-8 · LF") on the right.
- Banners explain read-only, restored drafts, merges and conflicts in place, with their next actions as buttons; the icon sits in the margin.

## Do's and Don'ts

### Do:
- **Do** keep every new working area on the margin column (44px) with text starting 14px right of the rule.
- **Do** say why in place: read-only, too large, binary, permission denied, each with the next possible action.
- **Do** use Red Pen only for unsaved, conflict and destructive states.
- **Do** draw icons from the app's single 24px stroke set (1.75px stroke).
- **Do** keep sizes and dates in Italian formats ("10,8 kB", "26 ott 21:36") with tabular figures.
- **Do** design every addition in all three skins and both modes; skins change tokens, never structure.

### Don't:
- **Don't** put squares behind content or turn the page into graph paper.
- **Don't** use cream or warm paper for the ground; the notebook paper is cool white (#FCFDFE).
- **Don't** use monospace for labels or headings.
- **Don't** add shadows to anything that sits on the page.
- **Don't** use emoji or Unicode glyphs as icons.
- **Don't** give a skin its own layout, navigation or controls.
