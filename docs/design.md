# Design of Time Tracker for Notion

This app's own design choices. They apply to this app only (see CLAUDE.md, "Decisions stay in this repository"). Everything not covered here follows Material 3 (the material-design-3-ui skill).

- Seed `#F04438` (red), green tertiary (`#16A34A`) for Start when a workspace has no colour.
- Signature element: the timer. The elapsed time sits on a nine-lobed cookie shape (a
  Material 3 Expressive shape), on both the idle and the running screen:
  idle it stands still at 00:00:00; running it turns slowly and springs in when the timer
  starts, over a slowly breathing glow. No progress ring:
  a running timer has no target. Start and Stop are Material 3 Expressive medium buttons
  (56dp, Title Medium label, 24dp icon): Start fully round, Stop a rounded square (like its icon),
  both tightening to 12dp corners while pressed (Expressive's `ButtonShapes` morph). They
  sit on the cookie's bottom edge, overlapping it by half their height, as a FAB anchored to a
  surface does: labelled, full size, and never over the time. Because they sit on the cookie
  they are never see-through: busy, they keep their colour with Expressive's loading indicator; unavailable, they
  take a solid grey.
- The grouped look: settings rows sit on tiles in `surfaceContainer` on the lighter page
  (`surface`). Tiles that belong together form a group with 20dp outer corners, 4dp corners
  and a 2dp gap between tiles, and 16dp to the screen edge. No divider lines. Row titles are
  Title Medium. Cards (`AppShapes.Group`: the timer's fields, a preset's fields, banners) use
  the same 20dp corner and tile colour.
- Screen titles are bold (Title Large SemiBold in the theme: the top bars and empty states).
  A settings page has a large bold title that shrinks into the bar on scroll, and its Back
  arrow sits in a round container. Other top-bar icons are plain.
- Settings is a short list of six rows in three untitled groups, each with an icon: Notion
  (showing who is signed in) and Sync (On or Off); Workspaces (how many) and Notion entry
  actions (how many of the two are shown); Appearance (the theme) and Language (the chosen
  language). Each opens its own page; the app name and version close the list. Messages
  ("Signed in", "Workspace saved") show on whichever page is open.
- On those pages: a switch shows a check when it is on. The Sync page is about one switch, so
  that switch is the page's one stand-out element (a pill in `primaryContainer`). What syncing
  stores and where is footer text under the group, with the info icon above it
  (`ui/theme/SettingsInfo.kt`, Android only); the app has no illustrations. Theme and
  time format are connected buttons (two or three short options); language and date format
  are rows that show the current value and open a list (seven languages; three date formats
  are too wide for buttons on a phone). Workspaces are tiles with a pen and a drag handle,
  and Add workspace is the last row of the group. Delete synced settings is a row with a red
  bin, and still asks first.
- (Android) Where connected buttons get less than 112dp each (scaled with the text size: a three-way choice with large text), they use 8dp side padding and the chosen one shows only its fill, without the check, so a word never breaks in the middle ("Syst-em" before 2026-12-05).
- Idle and running share one layout, top to bottom: preset chips; the workspace as the
  screen's title (Headline Small, its colour dot; idle, a button opening the workspace menu,
  each workspace with its dot); the cookie with Start or Stop; one card (`AppShapes.Group`)
  holding every timer field; the lists.
- Presets are made and changed in one place: the pen after the preset chips opens Manage
  presets (a list row per preset: its name over its workspace with colour dot, a pen to edit
  and a drag handle to move it within its workspace), with New preset as a dialog action. New and Edit open a full-screen editor: the name
  on top on its own, then a card (`AppShapes.Group`) with what the preset fills in (workspace,
  description, extra fields; required ones marked but not enforced); editing adds Remove
  preset at the bottom, with a confirmation. A new preset starts from the timer form.
  Before the first preset, a "New preset" chip stands in for the chips.
- The card's fields are standard outlined fields with the field's name as its own floating
  label: description, start time (and end time while running), extra fields. Idle, the start
  time is empty ("Now") unless the user picks one for a timer they forgot to start.
- List sections (Active timers, Recent time entries) start with a Title Medium heading and
  are set apart by space, not dividers. Their entries are list rows (at least 56dp high, icon
  buttons with full 48dp touch targets), not a card each; a recent entry shows its workspace
  colour as a dot at the start.
- Preset chips keep Material's 48dp touch target.
- Start is green and Stop is red whatever the theme or wallpaper colours (a workspace colour
  replaces the green), so their meaning never depends on Dynamic color.
- The icon is a round dial in orange → red → magenta with a white elapsed-time slice (35%
  opaque), a white hand and a white pivot. On Android it sits on a plain white background; on
  Windows (app, taskbar, installer) it stands on its own, bare, with no background. The tray shows
  the same dial, grey while idle and in the running workspace's colour. The Android launcher
  shortcuts show it in the workspace colour on white.
- The launcher icon comes from `windows/scripts/generate-icons.cjs` (`npm run icons`), which
  also draws the Windows icons. Edit the artwork there, not the generated XML.
- The Windows app does not follow Material: it follows Fluent 2 and the Windows 11 Settings app,
  with the colours of `windows/src/index.css` (`--fl-*`). Its timer keeps the same order as on
  Android, so the two apps are recognisably the same. These are this app's choices for Windows:
  - **Timer.** A card with the workspace (a drop-down with the workspace's colour dot), the
    elapsed time (40px, the largest thing on screen) and Start or Stop beside it; the button moves
    to its own line when the word doesn't fit. Below it a card with every field: an icon in front
    of each field instead of a label above it (the icon's tooltip and the field's accessible name
    say what it is; the field's placeholder is the name of the Notion column). Then the presets as
    buttons with 4px corners, then Active timers and Recent time entries as lists in a card.
  - **Colour.** A workspace is shown as an 8px dot, never as a stripe along an edge. Start is
    green and Stop is red (a workspace colour replaces the green, as on Android).
  - **Settings** is a hub of setting cards (icon, title, a line that says what is set now, a
    chevron). A card opens its own page: Notion, Workspaces, Notion entry actions, Appearance,
    Sync. A page has a back arrow and the path "Settings › Page"; Back and Escape lead from a page
    to the hub and from the hub to the timer. Under the heading "Windows" the cards "Keep window on
    top" and "Start with Windows" carry their switch on the hub itself.
  - **Switch or check box.** A setting that takes effect at once is a switch with "On" or "Off"
    written beside it. A check box is only for a form that is saved with Save (the workspace
    form).
  - **Messages.** A warning, an error or a notice inside a screen is a message bar: an icon, a
    short sentence and, where there is something to do, one button (Retry, Open settings).
  - **Set-up screens** ("Connect to Notion", "Add a workspace"): an icon in a 56px tinted circle,
    one title, one sentence and one button.
  - **Text** is never smaller than 12px. Corners: 4px on controls, 6px on cards, 8px on dialogs.
    Every control has a visible focus ring and icon-only buttons have a name for screen readers.
