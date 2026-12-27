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

| Tools present             | Surface                                                                    | Logins                                        | Its quirks                               |
| ------------------------- | -------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------- |
| `mcp__Claude_Browser__*`  | Claude Desktop's in-app browser                                            | the person's, in Desktop's browser profile    | [claude-desktop.md](claude-desktop.md)   |
| `mcp__t3-code__preview_*` | T3's server browser: headless Chrome on the machine the T3 service runs on | the person's, in the server browser's profile | [t3.md](t3.md)                           |
| `mcp__chrome-devtools__*` | a Chrome the MCP starts with its own fresh profile                         | none                                          | [chrome-devtools.md](chrome-devtools.md) |

Read the file of the surface before its first call; `chrome-devtools.md` also covers a headless Chrome
started from the command line, and `t3.md` showing the workstation's graphical browser.

A terminal Claude session has neither signed-in surface. A page behind a login goes to a signed-in
surface only. Where the session has none, report the site as unavailable and stop that part of the
work. Where the site answers with its sign-in page, show the person that page as below and ask for the
sign-in. Unattended, leave that page open in the thread's one tab for the site, which a later run
reuses instead of opening another, name it in the report and stop that part of the work. A page without a login (a dev server, a public page, a link that
carries its own access, such as an e-sign review link) goes to the first of these that works: chrome-devtools, the repository's own automation (such as Playwright).
It goes to a signed-in surface only where the request asks for browser work.

Never enter a password and never sign in: the person signs in. A cookie, token or local storage
value may be read in the page to make a call there; it is never printed, copied or committed.

- **Claude Desktop:** the person signs in in Desktop's Browser pane.
- **T3:** an agent opens the site with `preview_open` and `open: true`, a tab it already holds in the
  background included, and the person takes control of that tab in
  T3 and signs in there. A Google sign-in refused there goes to `bench-remote-browser` ([t3.md](t3.md)). Later threads of the same T3 service get that login. A sign-in popup,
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
