# Changelog

Forked from pi-droid-styling 2.18.0; earlier history: https://github.com/sting8k/pi-droid-styling/blob/main/CHANGELOG.md

## 0.4.3 - 2026-12-14

### Fixed
- File completion (`@` mentions and Tab path completion) now opens in the same panel as the slash menu, right above the input head row and floating over the transcript in fullscreen. It used to show Pi's stock list under the input, with `→` markers and no panel background, which pushed the input up. The panel is headed `files`, shows each file's name with its directory, and its hint reads `tab/↩ insert`.

## 0.4.2 - 2026-12-08

### Changed
- In fullscreen, every panel is the same floating pane over the bottom of the transcript, right above the input head row: the slash menu, selectors in the input area (`/settings`, `/model`, `/resume`, `/tree`, extension dialogs) and extension overlays such as `/mcp`. Opening one no longer pushes the transcript up (selectors used to grow the input area), and the head row, input and footer keep their rows. Extension overlays that Pi would draw as a centered bordered box now use the panel look, with the box's title as the header row; their keys and mouse work as before. Overlays anchored elsewhere (floating windows, full-screen viewers) and regular mode are unchanged. The panels are compact like the slash menu: a selector shows as many items as the slash menu (Pi's autocomplete max items, 5 by default, instead of up to 8), and an extension panel that sizes itself from the terminal height gets half the screen (at least 12 rows) instead of all of it.

### Fixed
- Text answers in ask-user forms no longer show a second input head row and statusline. The form reused pi-geek-tui's input zone, so the `user@host` row and the model/context footer showed up inside the answer box, and images pasted into the main prompt afterwards could fail to attach. Extensions that borrow the editor now get Pi's plain editor.

## 0.4.1 - 2026-11-30

### Added
- Update notices now come back after `/reload`, and `/check-updates` checks for new Pi and package versions on demand. Pi only checked at startup, and reloading cleared its notice.

## 0.4.0 - 2026-11-30

### Added
- The input uses the terminal's own cursor when Pi's `showHardwareCursor` setting is on, the way Claude Code does. The ink block is no longer painted over it, so terminal cursor effects such as blink, trails and smooth motion (Rex, Ghostty, kitty) show in the prompt. With the setting off, the ink block stays.

## 0.3.2 - 2026-11-25

### Fixed
- The thinking-level badge in the statusline changes as soon as Shift+Tab switches the level. It used to keep showing the previous level until the next redraw, such as the next keypress.

## 0.3.1 - 2026-11-22

Merged upstream pi-geek-tui 0.2.1–0.3.0.

### Changed
- Streamed answers keep a steady pace when the server sends text in large bursts. The reveal used to rush through each burst within 0.35 s and then stop until the next one. It now spreads each burst over the measured wait for the next one (0.25–0.5 s), and the fade widens with the speed (6–40 characters), so fast text fades in instead of popping in.
- Thinking that ends in a tool call stays visible as its own `thinking · …` row above the calls, as it does before an answer. It no longer folds into the tool group. Group heads no longer count thoughts, and the `T` thought badge is gone. This replaces the one-line thought rows inside a group that `Ctrl+T` used to show.
- Removed pi-geek-tui's own render throttle (one frame per 29 ms). Pi already limits rendering to one frame per 16 ms, so the extra layer only lowered the frame rate and spaced frames unevenly while scrolling.

### Fixed
- A mouse click on the top rows of a dialog or selector in the input area (an ask-user question box, `/model`, `/settings`) no longer freezes it. The click reached the editor hidden under the panel and moved keyboard focus there, so the dialog ignored every key. Panels now take no mouse input.
- Extension dialogs in the input area whose cursor marker the panel does not recognize (pi-askuserquestion, an extension's text input with a long prompt) no longer lose their last rows. They now get as many rows as the screen holds instead of 8.

## 0.2.3 - 2026-11-21

### Fixed
- Works with Pi 1.6, whose components return cached, read-only render output. In fullscreen the floating slash-command panel stays open while you scroll the transcript or drag a selection. Pi 1.6 paints those frames without re-rendering the editor, which used to close the panel.

## 0.2.2 - 2026-11-12

### Changed
- In fullscreen the slash-command panel floats over the bottom of the transcript instead of taking rows in the input zone. Opening or closing it no longer pushes the messages up, and the input head, input and statusline keep their rows. Regular mode keeps the panel in the input zone.

## 0.2.1 - 2026-11-12

### Added
- The slash-command panel also opens for a `/command` typed mid-prompt, after a space or at the start of any line. Pi only offers those suggestions with an extension such as [pi-inline-slash-commands](https://github.com/duylvh/pi-inline-slash-commands). Tab-forced path completion such as `cat /Us` keeps Pi's file list.
- Notices (warnings, errors, status lines) and markdown headings wrap like CSS `text-wrap: balance`. Text that wraps onto two to six lines is re-wrapped at the narrowest width that keeps its line count, so it no longer ends in a short stub line.

### Fixed
- Pi starts straight into the geek editor. Pi's own editor and footer used to flash for a moment first, and Rex drew a large cursor block at the left edge while they showed.
- The input cursor no longer reaches the last column. With `horizontalPadding: 0`, a full input row put the cursor block in the edge cell, which Rex stretches across its window padding into an oversized block.
- A drag selection over the input editor highlights and copies only the typed text. It used to invert the `›` prompt, hide the cursor block, and paint part of the rule row.
- Fullscreen clicks now toggle what you clicked. A click on a tool group expands or collapses that group, and a click on a collapsed thinking row shows that run. Pi hit-tested its own row layout, which tool groups and head rows change, so clicks used to toggle a hidden component and look broken.

## 0.2.0 - 2026-10-19

### Added
- Pasted images become `[Image #N]` tokens in the input (ported from pi-droid-styling). The image is copied to the session directory, one Backspace deletes the token, the token links to the copy in the chat, and submit sends the image when the model accepts images (the file path otherwise). `imageAttachments`, on by default.

## 0.1.0 - 2026-10-13

First release of pi-geek-tui, a single fixed terminal look for Pi 1.x. Screenshot and details in the README.

### Added
- A continuous rail down the chat. User and agent turns start with a head row (bold name, faint host, path and branch), and the user's prompt sits on a light surface.
- Tool calls are one row each: a badge and the main argument for Pi's built-in tools (`R` read, `$` bash, `E` edit, `W` write, `G` grep, `F` find, `L` ls), and the name plus `key value` pairs for any other tool. Consecutive calls fold under a `Done(N tool calls)` / `Running(…)` head, and Ctrl+O expands them with dim output.
- An input zone without a box. The head row shows the working-tree diff (`+N -N ~F`) and a matrix-scramble live state word.
- A one-row statusline: thinking-level badge, model, context use and cache hit, plus extension statuses. Context use is always kept.
- A slash-command panel above the input. Settings, model, resume and tree selectors use the same panel, height cap and windowing.
- Streamed answers reveal smoothly with a short fade at the end of the text (`revealAnimation`, on by default).

### Changed (from pi-droid-styling 2.18.0)
- Requires Pi 1.x: the peer dependency range for `@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui` is now `>=1.0.0 <2.0.0`. Pi 0.x is no longer supported.
- The extension no longer looks for `pi-ctx-kit`'s enhanced edit core to register its own `edit` tool. `pi-ctx-kit` dropped that core in 2.1.0, so the builtin `edit` (styled as before) is always used.
- Tool results no longer carry an unused `__outputChars` count in `details`. `__elapsedMs` is still stamped.
- Removed the dedicated renderers for the third-party `quick_edit`, `substitute_edit` and `target_edit` tools (no installed extension provides them any more). Their calls in old sessions now show as generic tool rows.
