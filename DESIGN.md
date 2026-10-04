---
name: Timetable Studio
description: A college timetable system that reads like a bound institutional register — warm paper, one gold, and dense data meant to be trusted.
colors:
  paper: "#f5f3ee"
  paper-soft: "#faf9f5"
  surface: "#ffffff"
  surface-sunk: "#f1eee6"
  rule-hairline: "#e4dfd3"
  rule-edge: "#cec7b6"
  rule-hover: "#b0a794"
  ink: "#1d1a15"
  ink-secondary: "#4b463e"
  ink-quiet: "#716b60"
  seal-gold: "#8a6a1f"
  seal-gold-deep: "#6d5316"
  on-seal: "#fdf8ec"
  flag-danger: "#b0392f"
  flag-warning: "#8a6512"
  flag-good: "#1c7357"
  flag-note: "#2b5d88"
typography:
  display:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.005em"
  title:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.005em"
  body:
    fontFamily: "Public Sans, system-ui, -apple-system, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.55
  dense:
    fontFamily: "Public Sans, system-ui, -apple-system, sans-serif"
    fontSize: "13.5px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Public Sans, system-ui, -apple-system, sans-serif"
    fontSize: "9.5px"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.15em"
  figure:
    fontFamily: "IBM Plex Mono, ui-monospace, SFMono-Regular, monospace"
    fontSize: "25px"
    fontWeight: 400
    lineHeight: 1.1
    letterSpacing: "-0.02em"
    fontFeature: "tabular-nums"
rounded:
  sm: "6px"
  md: "9px"
  lg: "12px"
  full: "99px"
spacing:
  xs: "6px"
  sm: "9px"
  md: "16px"
  lg: "22px"
  xl: "32px"
components:
  button:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  button-primary:
    backgroundColor: "{colors.seal-gold}"
    textColor: "{colors.on-seal}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  button-primary-hover:
    backgroundColor: "{colors.seal-gold-deep}"
    textColor: "{colors.on-seal}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  input:
    backgroundColor: "{colors.paper-soft}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "9px 11px"
  panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "22px 24px"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.full}"
    padding: "4px 10px"
  pill:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.full}"
    padding: "2px 8px"
---

# Design System: Timetable Studio

## Overview

**Creative North Star: "The College Register"**

A bound institutional ledger, made live. The system holds the one document a
college cannot get wrong — who teaches what, where, and when — so it is dressed
the way that document has always been dressed: warm paper rather than screen
white, one official gold used like a seal, ruled hairlines instead of boxes, and
a serif with a spine for anything that names a thing. Formality here is earned,
not decorative: a registrar is signing off on a term.

Density is the register's, not a dashboard's. Tables are allowed to be tight and
long; panels are allowed to breathe. Data lines up because it is meant to be
compared down a column, and every figure that can be compared is set in tabular
monospace. Nothing pulses, nothing floats. Type and rule-lines do the work that
a lesser system would give to cards and shadows.

Two full palettes ship. Light is the default and reads as ordinary office
software; dark is the studio look the `dev` account opens on. Neither is a tint
of the other — the shadow token reads as warm grey in light and as black in
dark, and the highlight dimmer *darkens* in dark where it *fades* in light. The
system is also read at a distance, projected in meetings, which is why the
secondary-text token clears 4.5:1 on every surface in both themes rather than
sitting at the prettier 3.5:1 a grey usually lands on.

**Key Characteristics:**
- Warm cream paper, never screen white, as the ground
- One gold, used as a seal — never as decoration
- Hairline rules and tonal steps carry structure; boxes are the exception
- Fraunces names things, Public Sans explains them, IBM Plex Mono measures them
- Both themes are first-class and authored separately
- Print always forces the light palette

## Colors

A warm, low-chroma neutral field with a single desaturated gold and four flag
colours that never leave their meanings.

### Primary
- **Seal Gold** (`{colors.seal-gold}`): the one accent. It marks the primary
  action, the current selection, the live state, and a wall-level constraint.
  Nothing else. In dark it lifts to a brighter brass so it survives the ground.
- **Seal Gold Deep** (`{colors.seal-gold-deep}`): the hover and pressed state of
  anything gold, and the colour of gold-on-tint text.

### Neutral
- **Paper** (`{colors.paper}`): the page ground. Warm cream, not white — screen
  white belongs to `surface` and only to raised things.
- **Paper Soft** (`{colors.paper-soft}`): input wells and table headers; a
  surface that is recessed rather than raised.
- **Surface** (`{colors.surface}`): panels, tables, anything lifted off paper.
- **Surface Sunk** (`{colors.surface-sunk}`): the secondary button ground, row
  hover, and the pill ground.
- **Rule Hairline / Edge / Hover** (`{colors.rule-hairline}` /
  `{colors.rule-edge}` / `{colors.rule-hover}`): three greys for three jobs — the
  divider between rows, the edge of a control, the border a control takes on
  hover. They are not interchangeable.
- **Ink / Ink Secondary / Ink Quiet** (`{colors.ink}` /
  `{colors.ink-secondary}` / `{colors.ink-quiet}`): the name of a thing, the
  prose about it, and its metadata.

### Tertiary — the flags
- **Danger** (`{colors.flag-danger}`), **Warning** (`{colors.flag-warning}`),
  **Good** (`{colors.flag-good}`), **Note** (`{colors.flag-note}`): a broken
  hard rule, a soft one, a published timetable, an informational marker. Each
  has a matching low-alpha `-bg` tint for the ground behind it.

### Named Rules

**The One Seal Rule.** Gold marks authority, not interest. A primary action, the
current selection, or a constraint that cannot be broken. If gold appears on
something the reader cannot act on and that is not live, it is wrong.

**The No Literal Rule.** A hex or `rgba()` outside the two `:root` blocks is a
bug, not a shortcut — it will be right in one theme and wrong in the other. A
tint of a token is `color-mix(in srgb, var(--token) N%, transparent)`, never a
baked rgba.

**The Flags Keep Their Meanings.** Red is a broken hard rule. Amber is a broken
soft one. Green is live. Blue is a note. None of the four is ever used because
it looked good there.

## Typography

**Display Font:** Fraunces (with Georgia, serif)
**Body Font:** Public Sans (with system-ui)
**Data Font:** IBM Plex Mono (with ui-monospace)

**Character:** Fraunces is the certificate hand — it names pages, panels and
records, and it is the only place the system allows itself a flourish. Public
Sans is the clerk: neutral, legible small, carrying every explanation and every
control. IBM Plex Mono appears only where digits must line up.

### Hierarchy
- **Display** (600, 17px, 1.2): page titles and the top bar.
- **Title** (600, 15px, 1.4): the name of a record — a rule, a teacher, a panel
  heading. Fraunces.
- **Body** (400, 14px, 1.55): the default. Prose caps at 66ch.
- **Dense** (400, 13.5px, 1.6): explanatory prose inside a long list, where 14px
  would make the page unscannable. Caps at 64ch.
- **Table** (400, 13px): tabular data, which is allowed to run denser than prose.
- **Label** (600, 9.5px, 0.15em, uppercase): field and column labels. Always
  `ink-quiet`, always tracked, never a sentence.
- **Figure** (400, 25px, -0.02em, tabular): the one number a row exists to
  report. IBM Plex Mono.

### Named Rules

**The Mono Is A Ruler Rule.** Monospace appears only for code, data, or
measurement — a weight, a period count, a room number, a time. Monospace used to
make something look technical is costume and is rejected.

**The Serif Names, The Sans Explains.** Fraunces for what a thing *is*; Public
Sans for everything said *about* it. A Fraunces control label or a Fraunces
paragraph is a mistake in both directions.

## Layout

A fixed left rail (264px) that collapses to an icon strip and then out of the
layout entirely, beside a single scrolling content column. Pages are built from
shared furniture rather than per-page invention: `.page-head` (title left, its
one or two controls right), `.section-head` (a tracked uppercase band label with
optional right-hand content), `.page.narrow` (one 600px reading column, every
panel on the same edge), `.facts`, `.kv`, and `WeekTable` for anything
days-across / periods-down.

Spacing runs on a 6 / 9 / 16 / 22 / 32 rhythm. Tight groups, generous separation
between them, more space above a heading than below it.

Responsive behaviour is **structural, never fluid type**: the rail collapses,
tables scroll inside `.table-wrap`, and long rows restack. Because the rail
consumes a fixed 264px, a page that must adapt to its own column width uses a
**container query**, not a viewport media query — a viewport breakpoint fires at
the wrong moment for content sitting beside a rail that collapses on its own
schedule.

### Named Rules

**The Body Never Scrolls Sideways.** Wide content — tables, grids, code —
scrolls inside its own `overflow-x` container. The page body scrolling
horizontally is a bug.

**The Status Bar Never Wraps.** Every child of `.statusbar` is `flex:none` and
`white-space:nowrap`; container queries drop items in a decided order as it
narrows. Text wrapping there has been fixed once and must not return.

## Elevation & Depth

Observed, and provisional rather than doctrine: the system is close to flat.
Depth comes from tonal steps (`paper` → `surface-sunk` → `surface`) and from
hairline rules, not from stacked shadows. Two shadow tokens exist and are used
sparingly — panels, popovers, the sign-in card, a slider thumb — and both carry a
real offset and a soft blur.

### Shadow Vocabulary
- **Resting** (`0 1px 2px rgba(30,27,22,.06), 0 10px 26px -20px rgba(30,27,22,.45)`):
  panels and small lifted controls. Warm grey in light, black in dark.
- **Overlay** (`0 30px 80px -36px rgba(30,27,22,.42)`): modals and the sign-in
  card only.

## Shapes

Three radii and one full round, and each has a job: **6px** for small square
controls (icon buttons), **9px** for anything you type into or press,
**12px** for a panel or a table, and **99px** for chips and pills, which are the
only shapes allowed to be fully round because they read as tags rather than
containers.

Borders are 1px and always a rule token. There is no second border weight.

### Named Rules

**The Hairline Rule.** Structure is drawn with a 1px rule in a `rule-*` token. A
coloured border thicker than 1px on a card, list item or callout is rejected —
it is the most recognisable tell of a generated interface.

## Components

Controls are **precise and unshowy, with a thin edge of restraint**. A button
looks like a button; a slider looks like a slider. Nothing announces itself, and
what pleasure the interface offers comes from the fit of things — alignment,
consistent hit areas, a hover that arrives in 140ms — rather than from effects.

### Buttons
- **Shape:** softly rounded (9px, `{rounded.md}`), 1px `rule-edge` border.
- **Default:** sunk surface ground, ink text, 500 weight, 13px, 8px/14px padding.
- **Primary:** gold fill, `on-seal` text, 600 weight. One per screen.
- **Ghost:** transparent, no border, `ink-secondary`; takes the sunk ground on
  hover. This is the register's quiet action.
- **Danger:** danger text on a 42% danger border; the tinted ground appears only
  on hover.
- **Hover / Focus:** ground and border shift together over 140ms on the house
  ease. Focus is the global 2px gold outline at 2px offset — never removed.
- **Disabled:** 40% opacity, `not-allowed`.

### Inputs / Fields
- **Style:** recessed — `paper-soft` ground inside a `rule-edge` border, 9px
  radius, 9px/11px padding. Inputs sit *into* the page, buttons sit *on* it.
- **Focus:** the border becomes gold. No glow, no ring beyond the global outline.
- **Label:** the 9.5px tracked uppercase Label role, above the field, never
  inside it as a placeholder.

### Chips and Pills
- **Chip:** fully round, 1px `rule-edge`, `ink-secondary`, 12px. Its `primary`
  variant takes the gold tint and gold line — this is a *selected* chip, not a
  decorative one.
- **Pill:** fully round, mono 11px, sunk ground. Pills carry a classification
  (lab, fixed, a count), never an action.

### Tables
- **Header:** the Label role on `paper-soft`, sticky, with a hairline beneath.
- **Rows:** 11px/16px cells, hairline between, `surface-sunk` on hover, and the
  last row loses its border. The `.name` cell steps up to full `ink` and 500.
- **Container:** `.table-wrap` — 12px radius, hairline border, and the only
  thing allowed to scroll sideways.

### Weight slider (signature)
The Rule manager's control, and the clearest statement of the system's method.
Every rule's slider shares one fixed track width in a right-hand column, so one
fill can be read straight against the next and the priority order comes off the
right edge without reading a number. The page is ranked by weight when it opens
and then holds that order until a deliberate re-sort — a row you have just moved
stays where you can see it, and says under which heading it now belongs.

- **Track:** 5px, fully round, filled to the weight with the row's rank colour
  and continuing in `rule-hairline`.
- **Rank colour** is ink weight, never hue: gold at 100 (a wall), then `ink`,
  `ink-secondary`, `rule-hover`, `rule-edge` as the weight falls. The flag
  colours stay out of it — they mean "breaking", not "important".
- **Two rank tokens, not one.** `--wt` draws the bar and is allowed to fade to a
  hairline; `--wt-ink` sets the 25px figure and stops at `ink-muted`. A track may
  be nearly invisible. A number may not.
- **Read-only rank.** Without `rules.manage` the column renders as a measurement
  — static bar plus the band in words — not a disabled slider.
- **Thumb:** 14px, surface fill, 2px border in the rank colour, resting shadow;
  scales to 1.2 on hover and 1.32 while dragging.
- **Hit area:** the input is 44px tall with negative margins, so the 5px track
  keeps its lightness while the drag target stays a real one.
- **Figure:** the weight in 25px tabular mono above the track, right-aligned, in
  the rank colour.

## Do's and Don'ts

### Do:
- **Do** declare every colour twice, in `:root` and `:root[data-theme="dark"]`,
  and check a new effect in both themes before calling it done. A glow tuned on
  the dark grid usually disappears on the light one.
- **Do** reach for the shared page furniture — `.page-head`, `.section-head`,
  `.page.narrow`, `.facts`, `.kv`, `.table-wrap`, `WeekTable` — before inventing
  a layout.
- **Do** use `color-mix(in srgb, var(--token) N%, transparent)` for a tint.
- **Do** put the number a row exists to report in tabular mono, and align every
  such number in one column.
- **Do** use a container query when a page must adapt to its own column width.
- **Do** name a control for its effect and repeat that word in the confirmation.

### Don't:
- **Don't** write a hex or `rgba()` anywhere but the two `:root` blocks.
- **Don't** set colour, width or size with an inline `style`. If a page needs a
  new shape, it needs a class in `app.css`.
- **Don't** build a page out of same-size cards. This system draws structure
  with hairlines and tonal steps; a grid of identical bordered boxes is the
  lazy container, and a card inside a card is always wrong.
- **Don't** ship a row of headline figures for every count on a page. The 27px
  display numbers are for the two or three a page actually exists to report;
  everything else is a `.facts` strip or a `.kv` list.
- **Don't** put a coloured border thicker than 1px on the side of a card, list
  item, or callout.
- **Don't** use monospace to make something look technical.
- **Don't** add an animation that ignores `prefers-reduced-motion`, and don't
  add motion that carries no state change.
- **Don't** let secondary text sit below 4.5:1. This system is projected in
  meetings; grey-on-cream at 3.5:1 disappears from the third row.
