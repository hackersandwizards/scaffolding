# chrome-devtools MCP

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
- A browser that code or an MCP server starts uses a fresh profile from `mkdtemp` under
  the OS temp folder, removed after the run, never a persistent signed-in profile.
- Where the person reports a page slow that a clean headless run measures fast, copy their Chrome
  extensions from the profile folder on disk into your own headless profile (puppeteer
  `enableExtensions`) and measure again; never read the profile through the running browser.
