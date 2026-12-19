---
name: browser
description: >-
  Which browser tool does each verb (open a signed-in tab, navigate, run JavaScript in the page,
  read, click or type, wait, close) on each surface: Claude Desktop's in-app browser, T3's server
  browser, the chrome-devtools MCP; how the person signs in on each, and each surface's measured
  quirks. Load before a site skill's first browser call and for any rendered-page, frontend or
  signed-in UI check ("open a tab", "in-app browser", "server browser", "preview_open",
  "chrome devtools", "is it signed in").
---

# Browser

## Which surface this session is on

Read it off the tools the session has. Search deferred tools (`ToolSearch` or equivalent) before
calling a set absent.

| Tools present             | Surface                                                                    | Logins                                        |
| ------------------------- | -------------------------------------------------------------------------- | --------------------------------------------- |
| `mcp__Claude_Browser__*`  | Claude Desktop's in-app browser                                            | the person's, in Desktop's browser profile    |
| `mcp__t3-code__preview_*` | T3's server browser: headless Chrome on the machine the T3 service runs on | the person's, in the server browser's profile |
| `mcp__chrome-devtools__*` | a Chrome the MCP starts with its own fresh profile                         | none                                          |

A terminal Claude session has neither signed-in surface. A page behind a login goes to a signed-in
surface only. Where the session has none, or the site answers with its sign-in page, report the
site as unavailable and stop. A page without a login (a dev server, a public page, a link that
carries its own access, such as an e-sign review link) goes to the first of these that works: chrome-devtools, the repository's own automation (such as Playwright).
It goes to a signed-in surface only where the request asks for browser work.

Never enter a password and never sign in: the person signs in. A cookie, token or local storage
value may be read in the page to make a call there; it is never printed, copied or committed.

- **Claude Desktop:** the person signs in in Desktop's Browser pane.
- **T3:** an agent opens the site with `preview_open`, and the person takes control of that tab in
  T3 and signs in there. Later threads of the same T3 service get that login. A sign-in popup,
  such as Sign in with Google, opens in a tab the panel never shows: before the person clicks, run
  `preview_evaluate` with `window.open = u => { location.href = u; return null; }` on their tab and
  tell them not to reload it; a popup already open shows in `preview_status`: load its URL into
  their tab with `preview_open` and close it with `t3_preview_close`. A login in the T3
  app's own browser panel lands in the desktop app's profile, never the server browser's.

A job that needs a displayed pane, such as a native macOS file panel, is a Claude Desktop job: T3's
browser is headless.

## The verbs

| Verb                            | Claude Desktop (`mcp__Claude_Browser__`)                                | T3 (`mcp__t3-code__`)                                                                                   | chrome-devtools (`mcp__chrome-devtools__`)            |
| ------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Open a tab                      | `preview_start {url}`, or `tabs_create`; `tabs_context` lists open tabs | `preview_status` first, then `preview_open {url}`; `t3_preview_list` lists tabs                         | `new_page`; `list_pages`                              |
| Navigate                        | `navigate`                                                              | `preview_navigate`                                                                                      | `navigate_page`                                       |
| Run JavaScript in the page      | `javascript_tool`                                                       | `preview_evaluate`, returns `{value}` up to 64 KB                                                       | `evaluate_script`                                     |
| Read text                       | `get_page_text`                                                         | `preview_snapshot` (visible text cut at 2,000 characters in one measured read), else `preview_evaluate` | `evaluate_script`                                     |
| Read the accessibility tree     | `read_page`, `find`                                                     | `preview_snapshot`                                                                                      | `take_snapshot`                                       |
| Screenshot                      | `computer` `screenshot`                                                 | `preview_snapshot` with `save=true`                                                                     | `take_screenshot`                                     |
| Click, type, hover, select, key | `computer`, by screenshot coordinate                                    | `preview_act`, by `locator='aria-ref=<ref>'` from `preview_snapshot`                                    | `click`, `fill`, `hover` by snapshot uid, then `press_key` by key name |
| Wait                            | `computer` `action: "wait"`                                             | `preview_wait_for` (locator, selector, text, URL)                                                       | `wait_for`                                            |
| Resize                          | `resize_window`                                                         | `preview_resize`                                                                                        | `resize_page`                                         |
| Network log                     | `read_network_requests`                                                 | none                                                                                                    | `list_network_requests`                               |
| Close                           | `tabs_close`                                                            | `t3_preview_close`; every tab also closes when its thread ends                                          | `close_page`, never the last open page                |

A site skill's `allowed-tools` lists the tools of both signed-in surfaces, and its steps name the
verb. Where a site skill names a tool of one surface, use that verb's row for the other.

In Claude Desktop's or T3's browser, an unsized pane, and any frame after a navigation, can answer
`innerWidth` 0, with `innerHeight` and `scrollHeight` 0 too and every rect stale: most read zero,
some plausible and wrong. Element lists still come back correctly. Test `window.innerWidth`, never
the rect: resize with the surface's Resize verb, confirm `innerWidth` is non-zero, then measure.

## Claude Desktop in-app browser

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

### Geometry

- **A zero-size pane** (above): re-running the JS does not clear it; one `resize_window` with an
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

## T3 server browser

Measured so far: signed-in reads from a Claude Haiku thread and a Codex Sol thread on the default profile.

- Call `preview_status` first: it lists this thread's tabs, a pending dialog (answer it with
  `preview_dialog`), who controls each tab, and the profiles `default` and `incognito`. The person's
  logins sit in `default`; the status shows no login state, so only the site's page shows whether
  it is signed in. Act only on your own tab or
  an unclaimed one no person controls; read a tab a person drives with `preview_snapshot` only.
- `preview_open` reuses the thread's current tab. Parallel subagents of one session each pass
  `reuseExistingTab=false` and then their own returned `tabId` on every call.
- An `aria-ref` dies on navigation, on a new snapshot and on a handoff: take a fresh
  `preview_snapshot` before each `preview_act`.
- A `preview_evaluate` result over 64 KB does not come back: keep the value on `window` and read
  it in slices. A call whose script runs longer than 15 s fails with `evaluate timed out after
  15000ms`: start a longer script without awaiting it, have it store its result on `window`, and
  read that in a later call. A timed-out script keeps running: before re-sending a write loop,
  read what it already wrote.
- At most 8 tabs per agent session and 32 per server: close your own with `t3_preview_close`.
- T3's own web UI (its settings pages included) opens in the server browser once paired: create a
  short-lived session with `t3 auth pairing create --scope <scope>... --ttl 5m --base-url <server
  origin> --json`, open its `pairUrl`, then the page, and revoke the session with
  `t3 auth session revoke <id>` afterwards. The scopes are the caller's to name.

### Show a workstation's graphical browser in T3

Use this when the person must drive the workstation's installed Chrome, a sign-in included. It is
the one launch of the installed Chrome and its persistent profile; every automated launch stays on
Chrome for Testing with a temporary profile. On the
workstation, start the session with `bench-remote-browser`, on its `PATH`:
`bench-remote-browser start --profile <name> --port <port> --url about:blank --background`. It
prints the viewer URL, bound to `127.0.0.1` only. `bench-remote-browser status --profile <name>`
exits 0 while it runs; `bench-remote-browser stop --profile <name>` ends it and keeps the profile.
Open the viewer with `preview_open` using `target: {kind: "environment-port", port, path}`, path
`/vnc.html?autoconnect=1&resize=scale`. Check screen and input on `about:blank` before the sign-in
page opens in the inner browser. The inner browser keeps its own profile on the workstation; T3's
preview profile only hosts the noVNC viewer.

The noVNC canvas shows the inner browser's pixels. Read its URL bar and visible state with
`preview_snapshot`; DOM tools see the viewer. Leave input to the person during sign-in. If keyboard
translation drops punctuation, the person sends non-secret text through noVNC's Clipboard panel and
pastes it into the inner browser with Ctrl+V. Clipboard runs one way only, client to workstation:
keep workstation-to-client sharing disabled. When the interactive check is done, close the preview
and run `bench-remote-browser stop`.

## chrome-devtools MCP

- A full page reload kills an `evaluate_script` that waits, with "Execution context was destroyed":
  read state at once with `waitForStableDom: false`.
- `resize_page` changes only the viewport box; use `emulate` with touch on for a phone's controls,
  DPR or a mobile user agent.
- `take_screenshot` refuses a `filePath` outside the repository: save inside it and move the file.
- `lighthouse_audit` with `mode: "snapshot"` audits accessibility, best practices and SEO of the
  page as it stands, an open pane included, in about 2 s; it leaves out performance, which takes a
  performance trace.
- Where a style does not take, `get_css_styles` on the element's snapshot uid lists the rules by
  cascade layer, the overridden declarations marked `[overloaded]` with their source lines.

## Headless Chrome from the command line

- Chrome for Testing is the build puppeteer or Playwright installs to its shared cache, 570 MB a
  build. On macOS never launch `/Applications/Google Chrome.app`, whose headless instance takes the
  person's Dock click, and pass `--use-mock-keychain --password-store=basic`, or macOS asks the
  person for the keychain password.

- Headless Chrome from the command line lays a page out at least 500 px wide: `--window-size=375,…` with `--screenshot` cuts a 500 px layout to 375, which looks like text overflowing the right edge. Set a phone width through CDP instead (`page.setViewport`, or the chrome-devtools MCP's `resize_page`).
- A browser that code or an MCP server starts for a test uses a fresh profile from `mkdtemp` under
  the OS temp folder, removed after the run, never a persistent signed-in profile.
- Where the person reports a page slow that a clean headless run measures fast, copy their Chrome
  extensions from the profile folder on disk into your own headless profile (puppeteer
  `enableExtensions`) and measure again; never read the profile through the running browser.
