# Claude Desktop in-app browser

- **An element `ref` does not survive the session**: never store one. A `ref` on `computer`
  `left_click` resolves to a stale coordinate: take click coordinates from a screenshot.
  `hover` by `ref` is reliable: it scrolls the target into view, lands on its centre and reports
  that landing in CSS pixels, 1.6x the tool coordinate for the same point. Re-read any rect taken
  before it.
- **`preview_start` refuses in an unattended run.** Start a dev server through Bash there.
- **`preview_start {url}` returns tab `seed` carrying whatever session the profile holds**; no
  preview open is no evidence the site is unavailable. A `preview_start` timeout is no evidence
  that no tab exists: read `tabs_context`.
- **The permission classifier refuses single calls**, usually transiently: a `fetch`, a
  `navigate`, `preview_start` itself (7 of 92 `preview_start` calls on one site's page, under a
  different stated reason each time), a `computer` `type` or a `javascript_tool` call ("Blocked
  by classifier"). Re-issue once, then try an explicit `navigate`, before writing the run off.
  After a blocked read-back of typed text, retry the read: never act on the typed-character count.
  Re-test a refusal or a browser that will not open in your own run before recording either.
- **`javascript_tool` dies at 30 seconds.** Keep an accumulator on `window` and page work into
  calls well under that, so a refusal or a timeout costs one call.
- **A result above the inline limit is saved to a file** under the session's `tool-results/`
  directory and the tool answers with its path. Read it with `jaq -r '.[0].text'`, drop the
  trailing `(captured at origin ...)` line, and parse the rest.
- **AdGuard filters this browser.** Its cosmetic rules reach no stylesheet the page can list. A
  control that exists but computes `display: none` with no inline style is an AdGuard rule only
  where the same page in Chrome for Testing shows it. Then stop and report the element, the
  matching rule and the `<site>#@#<selector>` exception that would restore it. Never change
  AdGuard's rules.
- **`tabs_context` ends with `The Browser pane is currently displayed` or `hidden`.** While it
  is hidden, `document.visibilityState` reads `hidden`, rAF is throttled and no list auto-loads
  on scroll from JS. A `computer` call repaints the pane and pulls the next rows in; a `wait` or a
  `hover` does not. The same holds for whatever a click builds: a dropdown's or a dialog's contents
  are not queryable until a `computer` screenshot has repainted the pane. Click, screenshot, then
  read. Neither `tabs_select` nor `preview_start` brings a hidden pane up: a person shows it.
- **`computer` `scroll` times out after 30 s** with "The Browser pane is currently hidden" and
  leaves the page where it was. Scroll in JS, 1500 px a step, wait 2 s, take a `computer`
  screenshot, and repeat until `scrollHeight` stops growing.
- **`navigate` can set the URL without waking a single-page app**: `location.href` reads back
  correct while the page stays as it was. `location.replace(<the URL>)` from inside the page, then
  a `wait` and a `computer` screenshot, renders it.
- **`computer` `zoom` ignores its `region`** and returns the whole frame. Re-screenshot at a
  larger `scale` instead.
- **A `navigate` clears the cached screenshot frame**, so the next `hover` or `left_click` by
  coordinate fails with "requires a prior computer{action:\"screenshot\"}", and a `browser_batch`
  drops its remaining steps. Take one `screenshot` after every navigation before any pointer call.
- **A gating read and the write it authorizes go in separate calls, with the write second.** A
  `browser_batch` stops on an error and not on a `null` or an empty result. An expansion and the
  query that reads it back split the same way.
- **A `hover` on the coordinate the pointer already occupies fires nothing.** Hover somewhere
  neutral first. `hover` the target and re-screenshot to check the aim.

## Geometry

- **A zero-size pane** (`innerWidth` 0): re-running the JS does not clear it; one `resize_window` with an
  explicit width and height does. Reset with preset `desktop` afterwards.
- **Scale x and y separately, off the frame each screenshot reports**: x by
  `frame_width / innerWidth`, y by `frame_height / innerHeight`. At 1280 wide x read `0.625`
  while y read both `0.6324` and `0.625`; scaling y by `0.625` instead of `0.6324` lands
  `0.0117 * css_y` short.
- Where a page is whole in the DOM, size the viewport to its own `scrollHeight` and read every
  rect at `scrollTop` 0.
- **Where a click misses**, arm a one-shot capture-phase `click` listener reading
  `e.clientX/clientY` that calls `preventDefault`, click once, compare against
  `getBoundingClientRect()`, and correct the coordinate. `elementFromPoint` cannot stand in for
  it: it divides the tool coordinate by the same factor that produced it.
- **The whole frame can go stale**, which looks like a control that will not respond: the listener
  puts the pointer at a uniform multiple of the intended point on both axes (10.4x measured), with
  `innerWidth`, `innerHeight` and `zoom` all reading normal. Call `preview_start` again on the
  same tab, which restores the factor.
- **The rendered image can be stale while the coordinates are not**: after two `resize_window`
  calls in a row the frame came back blank, or showed the page twice at a vertical offset, while
  the listener put the pointer on target. Fire the listener before reaching for `preview_start`;
  where it lands on target, click and trust the DOM read. Pick a viewport before the writes and
  leave it.
