import { afterAll, describe, test, expect, beforeAll, assert, beforeEach, afterEach } from "vitest";
import {
  readFileSync,
  cpSync,
  symlinkSync,
  mkdirSync,
  writeFileSync,
  readdirSync,
  globSync,
  existsSync,
  rmSync,
  renameSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { limit } from "@hackersandwizards/scaffolding/test-timeout";
import { spawnSync } from "node:child_process";
import { catalogPath } from "../catalog/path.ts";
import { brandFallbacks } from "../catalog/fallbacks.ts";
import { rewriteRoute, loadRoute, readRouteUntilRewritten } from "../catalog/route.ts";
import { rejection } from "../lib/rejection.js";
import { defined } from "../lib/defined.js";
import { pathToFileURL } from "node:url";
import { jsonObject } from "../lib/repo.ts";
import { until } from "./wait.ts";
import {
  BRAND_TOKENS,
  PREVIEW,
  browse,
  cache,
  containingText,
  made,
  matchingText,
  member,
  removeFixture,
  repo,
  requireFixtureSuccess,
  temp,
  withoutText,
  write,
} from "./checks-fixture.ts";

afterAll(() => made.forEach(removeFixture));

describe("catalog", () => {
  const invalidStorage = `window.astroThemeToggle = { getTheme: () => "light", setTheme: () => undefined };
    Object.defineProperty(Storage.prototype, "setItem", { value: Storage.prototype.setItem.bind({}) });`;
  test.each([
    ["read", 'localStorage.setItem("theme", "dark"); window.astroThemeToggle = {};', ""],
    ["observer", invalidStorage, 'document.documentElement.dataset.theme = "dark";'],
    ["click", invalidStorage, 'document.querySelector("button").click();'],
  ])(
    "catalog theme %s propagates unexpected browser errors",
    async (_, setup, trigger) => {
      const head = readFileSync(join(import.meta.dirname, "../catalog/Head.astro"), "utf8");
      const inline = head.split("<script is:inline>")[1].split("</script>")[0];
      const served = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: () =>
          new Response(
            `<!doctype html><html data-hw-night><body>
          <button data-hw-theme>Theme</button>
          <script>
            window.addEventListener("error", (event) => {
              document.documentElement.dataset.failure = event.error.name;
            });
            ${setup}
          </script>
          <script>${inline}</script><script>${trigger}</script>
          </body></html>`,
            { headers: { "Content-Type": "text/html" } },
          ),
      });
      try {
        const page = await browse(served.url.href);
        try {
          await page.until(
            `location.href === ${JSON.stringify(served.url.href)} && document.readyState === "complete"`,
          );
          expect(await page.evaluate("document.documentElement.dataset.failure")).toBe("TypeError");
        } finally {
          page.close();
        }
      } finally {
        await served.stop(true);
      }
    },
    limit(30_000),
  );

  // The tests build and serve a copy of test/fixture's own files, one per run, where lint and
  // format never read, so a stopped run's output reaches neither them nor the next run. Its
  // configs import ../../../catalog, which the link beside the copy keeps.
  let fixture = "";
  const astro = join(import.meta.dirname, "..", "node_modules", ".bin", "astro");
  beforeAll(() => {
    const work = temp(cache);
    fixture = join(work, "test", "fixture");
    const source = join(import.meta.dirname, "fixture");
    const own = ["ls-files", "-z", "--cached", "--others", "--exclude-standard"];
    for (const file of spawnSync("git", own, { cwd: source, encoding: "utf8" }).stdout.split("\0"))
      if (file) cpSync(join(source, file), join(fixture, file));
    symlinkSync(join(import.meta.dirname, "..", "catalog"), join(work, "catalog"));
    // The package the fixture's homeCss names, for every test that builds or serves the fixture.
    write(join(fixture, "catalog", "node_modules", "@acme", "ui"), {
      "package.json": JSON.stringify({
        name: "@acme/ui",
        version: "1.2.3",
        exports: { "./ui.css": "./ui.css" },
      }),
      "ui.css": ".acme-ui{color:red}\n",
    });
  });
  test("a build left in the copy is a file the gate's lint and format skip", () => {
    const left = join(fixture, "catalog", "custom", "_astro", "x.js");
    write(dirname(left), { "x.js": "a;b  ;\n" });
    const run = (...args: string[]) =>
      spawnSync("bun", ["--bun", ...args, left], {
        cwd: join(import.meta.dirname, ".."),
        encoding: "utf8",
      });
    const lint = run("eslint");
    expect(lint.status).toBe(0);
    expect(lint.stdout).toContain("File ignored");
    expect(
      run("prettier", "--check", "--log-level", "warn", "--no-error-on-unmatched-pattern"),
    ).toMatchObject({
      status: 0,
      stdout: "",
      stderr: "",
    });
  });
  test.each([
    [{ base: "/s", pages: ["types", "about.astro"] }, "/s/"],
    [{ base: "/s/", pages: ["index.astro"] }, "/s/catalog/"],
    [{ base: "/s/", pages: ["index.html.ts"] }, "/s/catalog/"],
    [{ base: "/s/", pages: ["index"] }, "/s/catalog/"],
    [{ base: "/s/", pages: ["[...slug].astro"] }, "/s/catalog/"],
    [{ base: "/s", pages: ["[slug].astro", "indexes"], dev: true }, "/"],
    [{ base: "/s", pages: ["index.astro"], dev: true }, "/catalog/"],
  ])("catalogPath for %j is %s", (input, expected) => {
    expect(catalogPath(input)).toBe(expected);
  });

  describe("brandFallbacks", () => {
    const tokens = {
      "--a": "calc(var(--b) + 1px)",
      "--b": "3px",
      "--c": "color-mix(in srgb, var(--a, var(--b)) 5%, white)",
      "--loop": "var(--loop)",
    };
    const css =
      ".x{a:var(--a);b:var( --b , calc(1px + var(--q)));c:var(--n, var(--b));d:var(--c);e:var(--z, 1px);f:var(--loop)}";
    test.each([
      {
        scenario: "nested var fallbacks",
        input: css,
        values: tokens,
        expected:
          ".x{a:var(--a, calc(var(--b, 3px) + 1px));b:var(--b, 3px);c:var(--n, var(--b, 3px));d:var(--c, color-mix(in srgb, var(--a, var(--b)) 5%, white));e:var(--z, 1px);f:var(--loop, var(--loop))}",
      },
      { scenario: "no token values", input: css, values: {}, expected: css },
      {
        scenario: "literal brand value with an absent token",
        input: ".x{a:brand-value(--b);b:brand-value( --n )}",
        values: tokens,
        expected: ".x{a:3px;b:var(--n)}",
      },
    ] as const)("resolves $scenario", ({ input, values, expected }) => {
      expect(brandFallbacks(input, values)).toBe(expected);
    });

    test.each([
      [".x{a:var(--b, calc(1px}", "no closing"],
      [".x{a:brand-value(--a)}", "no fixed value"],
      [".x{a:brand-value(--b, 1px)}", "one custom"],
    ])("reports the malformed declaration in %s", (input, error) => {
      expect(() => brandFallbacks(input, tokens)).toThrow(error);
    });
  });

  describe("rewriteRoute", () => {
    const route = [
      "import { parseStoryDefaultExport, parseStoryNamedExport } from 'astrobook/client';",
      "const { decorators, args } = parseStoryNamedExport(m, './a.stories.ts', 'One');",
      "---",
      "<StoryPage story={'a'} hasSidebar={true}>",
      "{isAstroComponent ? <m.default.component {...args} /> : <m.default.component {...args} client:load />}",
      "",
    ].join("\n");
    const drifted = route.replace(" client:load />", " client:visible />");
    test.each([
      ["one render branch", route],
      ["repeated render branches", `${route}${route.split("---")[1]}`],
    ])("rewrites a server-only story with %s", (_, input) => {
      const result = rewriteRoute("stories/a.astro", input, true);
      expect(result).toContain('import "virtual:scaffolding/catalog-css/stories";');
      expect(result).toContain("Astro.locals.hwCatalogLead = args?.lead;");
      expect(result).toContain("hasSidebar={true}");
      expect(result).not.toContain("client:load");
    });

    test("rewrites an interactive dashboard without its sidebar", () => {
      const result = rewriteRoute("dashboard/a.astro", route, false);
      expect(result).toContain("client:load");
      expect(result).toContain("hasSidebar={false}");
    });

    test("preserves a changed hydration directive on an interactive story", () => {
      expect(rewriteRoute("stories/a.astro", drifted, false)).toContain("client:visible");
    });

    test("a rewritten story does not change when rewritten again", () => {
      const out = rewriteRoute("stories/a.astro", route, true);
      assert(out, "the rewritten route");
      expect(rewriteRoute("stories/a.astro", out, true)).toBeUndefined();
    });

    test.each([
      {
        missing: "sidebar",
        path: "dashboard/a.astro",
        input: route.replace("hasSidebar={true}", ""),
        serverOnly: false,
        error: /sidebar/,
      },
      {
        missing: "client:load",
        path: "stories/a.astro",
        input: drifted,
        serverOnly: true,
        error: /client:load/,
      },
      {
        missing: "CSS import",
        path: "stories/a.astro",
        input: route.replace("'astrobook/client'", "'x'"),
        serverOnly: false,
        error: /CSS import/,
      },
      {
        missing: "recognized route folder",
        path: "other/a.astro",
        input: route,
        serverOnly: false,
        error: /CSS import/,
      },
    ] as const)(
      "refuses to rewrite a route missing its $missing",
      ({ path, input, serverOnly, error }) => {
        expect(() => rewriteRoute(path, input, serverOnly)).toThrow(error);
      },
    );
  });

  test("loadRoute reads a route another process is writing again until it is whole", async () => {
    const dir = temp();
    mkdirSync(join(dir, "stories"));
    const file = join(dir, "stories", "a.astro");
    const route = [
      "import { parseStoryDefaultExport, parseStoryNamedExport } from 'astrobook/client';",
      "const { decorators, args } = parseStoryNamedExport(m, './a.stories.ts', 'One');",
      "",
    ].join("\n");
    // Another process's Astrobook has truncated the file and writes it 50 ms later.
    writeFileSync(file, "");
    setTimeout(() => writeFileSync(file, route), 50);
    expect(await loadRoute(file, "stories/a.astro", false)).toContain(
      "virtual:scaffolding/catalog-css/stories",
    );
    expect(readFileSync(file, "utf8")).toBe(route);
    writeFileSync(file, "");
    const rewrite = (source: string) => rewriteRoute("stories/a.astro", source, false);
    expect(await rejection(readRouteUntilRewritten(file, rewrite, 100))).toContain("CSS import");
  });

  describe("the Astro catalog preset", () => {
    let dist: string;
    beforeAll(() => {
      dist = join(fixture, "dist");
    });
    const build = (args: string[] = [], env: Record<string, string> = {}, root = "catalog") =>
      spawnSync(astro, ["build", "--root", root, ...args], {
        cwd: fixture,
        encoding: "utf8",
        env: { ...process.env, CI: "", ...env },
      });
    const prepareBuild = (args: string[] = [], root = "catalog") => {
      const result = build(args, {}, root);
      requireFixtureSuccess(
        `astro build --root ${root} ${args.join(" ")}`.trim(),
        result.status,
        result.stdout + result.stderr,
      );
    };
    const prepareVariant = (name: string, options: string) => {
      const result = variant(name, options);
      requireFixtureSuccess(
        `astro build --config ${name}.config.mjs`,
        result.status,
        result.stdout + result.stderr,
      );
    };
    const page = (p: string) => readFileSync(join(dist, p, "index.html"), "utf8");
    const root = (html: string) => {
      const match = html.match(/Object\.assign\(document\.documentElement\.dataset,(\{.*?\})\);/);
      assert(match, "the catalog's root dataset assignment");
      return match[1];
    };
    const styles = (html: string) =>
      [
        ...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g).map((m) => m[1]),
        ...html
          .matchAll(/<link rel="stylesheet" href="\/_astro\/([^"]+)"/g)
          .map((m) =>
            readFileSync(join(dist, "_astro", defined(m[1], "stylesheet filename")), "utf8"),
          ),
      ].join("");
    const links = (html: string, rel: string) =>
      [...html.matchAll(new RegExp(`<link rel="${rel}" href="([^"]*)"`, "g"))].map((m) => m[1]);
    const barOf = (html: string) => {
      const match = /<template id="hw-catalog-bar">([\s\S]*?)<\/template>/.exec(html);
      assert(match, "the catalog bar template");
      const [, body] = match;
      assert(body, "the catalog bar");
      return body;
    };
    const robots = /<meta\b[^>]*\bname\s*=\s*["']?robots\b/i;

    const statePath = "dashboard/Parts/box-parts/two";
    const alonePath = "stories/Parts/box-parts/two";
    describe("shared default build", () => {
      let home: string;
      beforeAll(() => {
        prepareBuild();
        home = page("");
      }, limit(60_000));
      test("the catalog is the site's home, with its header and provenance", () => {
        // `nav`: an href from "/" counts from the base, the current item links to /catalog/, which
        // forwards to the home.
        expect(home).toContain(
          '<header class="fx-header"><a href="/">Fx</a><div class="hw-header-nav hw-catalog-nav"><nav class="hw-header-nav" aria-label="Main" data-hw-catalogs><a class="hw-header-link" href="/">Site</a><a class="hw-header-link" href="/catalog/" aria-current="page">Fx</a><a class="hw-header-link" href="https://example.com/other/">Other</a><a class="hw-header-link" href="//example.com/far/">Far</a></nav></div></header>',
        );
        expect(home).toContain(
          '<p class="hw-catalog-provenance"><span>fx catalog/stories ·</span> <span>@acme/ui v1.2.3 ·</span> <span>3 components ·</span> <span>24 states</span></p>',
        );
        expect(home).not.toContain("admin.localhost");
      });

      test("the rail displays groups in order with links to the selected preview states", () => {
        expect(home.indexOf(">Types <")).toBeLessThan(home.indexOf(">Parts <"));
        expect(home).toMatch(
          /<ul class="hw-catalog-names"><li><a href="\/dashboard\/Parts\/box-parts\/two\/">Box parts<\/a>/,
        );
        // `previewStates` in order: the first a component has wins.
        expect(home).toContain('<a href="/dashboard/Parts/many-parts/block-image/">Many parts</a>');
      });

      test("frames use their declared dimensions and lazy source", () => {
        // A frame names its page in data-src: the shell's script loads it once the tile nears the view.
        expect(home).toContain('data-src="/stories/Types/box-types/two/"');
        expect(home).not.toMatch(/<iframe[^>]* src=/);
        expect(readdirSync(join(dist, "stories/Parts/box-parts")).sort()).toEqual(["one", "two"]);
        // `previewSize` per group: a Types tile draws its frame whole at 1440 x 900, a Parts tile at
        // three quarters.
        expect(home).toContain(
          'data-frame-width="1440" style="aspect-ratio:1440/900"><iframe data-src="/stories/Types/box-types/two/"',
        );
        expect(home).toMatch(
          /<span class="hw-catalog-preview"><iframe data-src="\/stories\/Parts\//,
        );
      });

      test("the core shell marks brand elements that the scan should skip", () => {
        // The shell's own card, pill and rail (brand's search field and navigation list) carry
        // data-hw-shell, for brand-elements to skip.
        expect(home).toContain(
          '<aside class="hw-catalog-rail" data-hw-shell><div class="hw-search"><input class="hw-field hw-catalog-search" type="search"',
        );
        expect(home).toContain('<nav class="hw-nav" aria-label="Groups">');
        expect(home).toContain('<a class="hw-card hw-catalog-tile" data-hw-shell href=');
        expect(home).toContain('<span class="hw-pill" data-tone="neutral" data-hw-shell>');
      });

      test.each([
        ["", '{"hwScale":"dense","hwNight":""}'],
        [statePath, '{"hwScale":"screen","hwNight":""}'],
        [alonePath, '{"hwScale":"screen"}'],
      ] as const)("sets the scale, theme and root classes for /%s", (path, dataset) => {
        const html = page(path);
        expect(root(html)).toBe(dataset);
        expect(html).toContain('document.documentElement.classList.add(...["fx-root","fx-two"]);');
      });

      test.each(["", statePath])("adds the sidebar CSS to the shell at /%s", (path) => {
        expect(page(path)).toContain("#astrobook-sidebar");
      });

      test.each([alonePath])("omits the sidebar CSS from the standalone page at /%s", (path) => {
        expect(page(path)).not.toContain("#astrobook-sidebar");
      });

      test.each(["", statePath, alonePath, "catalog", "catalog/dashboard/Parts/box-parts/two"])(
        "/%s has no robots tag",
        (path) => {
          expect(page(path)).not.toMatch(robots);
        },
      );

      test.each([
        { path: "", title: "Fx catalog", description: "Lead.", canonical: "/" },
        {
          path: statePath,
          title: "Box parts: Two – Fx catalog",
          description: "Lead.",
          canonical: "/dashboard/Parts/box-parts/two/",
        },
        {
          path: alonePath,
          title: "Box parts: Two – Fx catalog",
          description: "Lead.",
          canonical: "/dashboard/Parts/box-parts/two/",
        },
        {
          path: "dashboard/Parts/box-parts/one",
          title: "Box parts: One – Fx catalog",
          description: "The first box.",
          canonical: "/dashboard/Parts/box-parts/one/",
        },
        {
          path: "stories/Parts/box-parts/one",
          title: "Box parts: One – Fx catalog",
          description: "The first box.",
          canonical: "/dashboard/Parts/box-parts/one/",
        },
      ])(
        "/$path exposes its title, description and canonical",
        ({ path, title, description, canonical }) => {
          const html = page(path);
          expect(html).toContain(`<title>${title}</title>`);
          expect(html).toContain(`<meta name="description" content="${description}">`);
          expect(links(html, "canonical")).toEqual([canonical]);
        },
      );

      test("preserves a plural acronym in a state title", () => {
        expect(page("dashboard/Parts/many-parts/two-pd-fs")).toContain(
          "<title>Many parts: Two PDFs – Fx catalog</title>",
        );
      });
      test(
        "the skeleton preview serves a built story from the repository root",
        async () => {
          // The skeleton's preview script, as a repository's root runs it.
          const { serve } = await import("../lib/serve.ts");
          const preview = await serve(
            ["sh", "-c", `cd ${fixture} && ${PREVIEW} --host "$HOST" --port "$PORT"`],
            {
              env: {
                PATH: `${join(import.meta.dirname, "..", "node_modules", ".bin")}:${process.env.PATH}`,
              },
            },
          );
          try {
            expect((await fetch(`${preview.url}/stories/Parts/box-parts/two/`)).status).toBe(200);
          } finally {
            preview.stop();
          }
        },
        limit(60_000),
      );

      describe("the rendered default catalog", () => {
        let served: ReturnType<typeof Bun.serve>;
        let painted: Awaited<ReturnType<typeof browse>>;
        beforeAll(async () => {
          served = Bun.serve({
            port: 0,
            hostname: "127.0.0.1",
            fetch: (req) => {
              const { pathname } = new URL(req.url);
              return new Response(
                Bun.file(join(dist, pathname, pathname.endsWith("/") ? "index.html" : "")),
              );
            },
          });
          painted = await browse(`${served.url}`);
        }, limit(60_000));
        beforeEach(async () => {
          await painted.evaluate(
            "localStorage.clear(); document.documentElement.dataset.fixtureReset = 'pending'",
          );
          await painted.send("Page.navigate", { url: served.url.href });
          await painted.until(
            `location.pathname === "/" && document.readyState === "complete" && !document.documentElement.dataset.fixtureReset && !!document.querySelector(".hw-catalog")`,
          );
        }, limit(60_000));
        afterAll(() => {
          painted?.close();
          void served?.stop(true);
        });
        test(
          "refits a sized tile after the search shows it",
          async () => {
            // A sized tile fitted while the search hid it is fitted again once the search shows it.
            const sized = `document.querySelector(".hw-catalog-preview[data-frame-width] iframe").style.transform`;
            await painted.until(`${sized}.startsWith("scale(") && ${sized} !== "scale(0)"`);
            const fitted = await painted.evaluate(sized);
            const search = (q: string) =>
              `(() => { const s = document.querySelector(".hw-catalog-search"); s.value = ${JSON.stringify(q)}; s.dispatchEvent(new Event("input", { bubbles: true })); })()`;
            await painted.evaluate(search("many"));
            await painted.evaluate(`dispatchEvent(new Event("resize"))`);
            // The resize has fitted the hidden tile: at scale 0, or marked to fit once shown.
            await painted.until(
              `document.querySelector(".hw-catalog-preview[data-frame-width]").hasAttribute("data-hw-unfit") || ${sized} === "scale(0)"`,
            );
            await painted.evaluate(search(""));
            expect(await painted.evaluate(sized)).toBe(fitted);
          },
          limit(60_000),
        );

        const groundToken =
          'document.documentElement.style.setProperty("--color-bg", "rgb(1, 2, 3)")';
        const groundRole =
          'document.documentElement.style.setProperty("--background", "rgb(4, 5, 6)")';
        const groundCSS =
          'document.head.insertAdjacentHTML("beforeend", "<style id=test-ground>@layer base { html { background: rgb(7, 8, 9); } }</style>")';
        test.each([
          ["no token or role value", "undefined", "rgba(0, 0, 0, 0)"],
          ["the brand token", groundToken, "rgb(1, 2, 3)"],
          ["the brand role", `${groundToken}; ${groundRole}`, "rgb(4, 5, 6)"],
          ["the story stylesheet", `${groundToken}; ${groundRole}; ${groundCSS}`, "rgb(7, 8, 9)"],
        ])(
          "the shell uses %s as its background",
          async (_, script, colour) => {
            await painted.evaluate(script);
            expect(
              await painted.evaluate(`getComputedStyle(document.documentElement).backgroundColor`),
            ).toBe(colour);
          },
          limit(60_000),
        );
        test(
          "the catalog reads the brand ink for body text",
          async () => {
            const ink = `document.documentElement.style.setProperty("--color-ink", "rgb(1, 2, 3)")`;
            // The shell's text reads brand's role or token, and a state's page whose CSS holds no reset
            // still draws the bar in the ink and its controls 28 px high.
            await painted.evaluate(ink);
            expect(await painted.evaluate(`getComputedStyle(document.body).color`)).toBe(
              "rgb(1, 2, 3)",
            );
          },
          limit(60_000),
        );

        test(
          "the dashboard bar takes the brand ink and keeps each control 28 px high",
          async () => {
            const ink = `document.documentElement.style.setProperty("--color-ink", "rgb(1, 2, 3)")`;
            await painted.evaluate(`location.href = "/dashboard/Parts/box-parts/two/"`);
            await painted.until(
              `location.pathname.startsWith("/dashboard/") && document.readyState === "complete" && !!document.querySelector(".hw-catalog-bar")`,
            );
            await painted.evaluate(ink);
            expect(
              await painted.evaluate(
                `[".hw-catalog-bar > a", ".hw-catalog-bar button", ".hw-catalog-tool", ".hw-catalog-step", ".hw-catalog-states li a"].map((s) => { const e = document.querySelector(s); return [getComputedStyle(e).color, e.getBoundingClientRect().height]; })`,
              ),
            ).toEqual(Array(5).fill(["rgb(1, 2, 3)", 28]));
          },
          limit(60_000),
        );

        test(
          "the dashboard reserves the brand focus room unless the story sets padding",
          async () => {
            await painted.evaluate(`location.href = "/dashboard/Parts/box-parts/two/"`);
            await painted.until(
              `location.pathname.startsWith("/dashboard/") && document.readyState === "complete" && !!document.querySelector(".hw-catalog-bar")`,
            );
            // The story keeps the focus ring's room, brand's --hw-focus-room, clear of <main>'s scroll
            // box and of the bar, which stays flush with <main>. The shell retypes none of brand's values:
            // without the room, the width and offset alone give none.
            const room = (set: string) =>
              painted.evaluate(
                `(() => { document.documentElement.setAttribute("style", ${JSON.stringify(set)}); const [m, b, s] = ["main", ".hw-catalog-bar", ".box"].map((q) => document.querySelector(q).getBoundingClientRect()); return [b.left - m.left, b.width - m.width, b.top - m.top, s.left - m.left, s.top - b.bottom, m.right - s.right]; })()`,
              );
            expect(await room("--hw-focus-width: 4px; --hw-focus-offset: 3px")).toEqual([
              0, 0, 0, 0, 0, 0,
            ]);
            expect(await room("--hw-focus-room: 9px")).toEqual([0, 0, 0, 9, 9, 9]);
            // A story's own padding on <main> wins over the room.
            await painted.evaluate(
              `document.head.insertAdjacentHTML("beforeend", "<style>main { padding: 2rem; }</style>")`,
            );
            expect(((await room("")) as number[])[3]).toBe(32);
          },
          limit(60_000),
        );

        test(
          "the dashboard follows and changes the shared theme",
          async () => {
            await painted.evaluate(`location.href = "/dashboard/Parts/box-parts/two/"`);
            await painted.until(
              `location.pathname.startsWith("/dashboard/") && document.readyState === "complete" && !!document.querySelector(".hw-catalog-bar")`,
            );
            // The bar takes brand's stored theme and writes its toggle there, so a choice made on the
            // repository's own pages carries into the catalog and back.
            await painted.evaluate(`localStorage.setItem("theme", "dark"); location.reload()`);
            await painted.until(
              `document.readyState === "complete" && !!document.querySelector("[data-hw-theme]")`,
            );
            expect(
              await painted.evaluate(
                `[document.documentElement.dataset.theme, document.querySelector("[data-hw-theme]").getAttribute("aria-pressed")]`,
              ),
            ).toEqual(["dark", "true"]);
            await painted.evaluate(`document.querySelector("[data-hw-theme]").click()`);
            expect(
              await painted.evaluate(
                `[document.documentElement.dataset.theme, localStorage.getItem("theme")]`,
              ),
            ).toEqual(["light", "light"]);
            // A flip by anything else on <html>, brand's switch in the header among them, is stored and
            // followed by Astrobook's toggle.
            await painted.evaluate(`document.documentElement.dataset.theme = "dark"`);
            await painted.until(`localStorage.getItem("theme") === "dark"`);
            expect(await painted.evaluate(`window.astroThemeToggle.getTheme()`)).toBe("dark");
          },
          limit(60_000),
        );

        test(
          "a standalone story reserves focus room without sharing its theme",
          async () => {
            // A state alone in the window keeps the room inside Astrobook's scrolling <main> too. It draws
            // in the day theme whatever the reader chose, as a tile's frame does, and keeps the choice.
            await painted.evaluate(
              `localStorage.setItem("theme", "dark"); localStorage.setItem("theme-toggle", "dark"); location.href = "/stories/Parts/box-parts/two/"`,
            );
            await painted.until(
              `location.pathname.startsWith("/stories/") && document.readyState === "complete" && !!document.querySelector(".box")`,
            );
            expect(
              await painted.evaluate(
                `(() => { document.documentElement.style.setProperty("--hw-focus-room", "6px"); const [m, s] = ["main", ".box"].map((q) => document.querySelector(q).getBoundingClientRect()); return [s.left - m.left, s.top - m.top, document.documentElement.dataset.hwAlone]; })()`,
              ),
            ).toEqual([6, 6, ""]);
            expect(
              await painted.evaluate(
                `[document.documentElement.dataset.theme, document.documentElement.classList.contains("dark"), localStorage.getItem("theme"), localStorage.getItem("theme-toggle")]`,
              ),
            ).toEqual(["light", false, "dark", "dark"]);
            // It turns at no flip of its own, so it leaves the stored choice alone: a tile's frame
            // writing it would turn every other page back.
            await painted.evaluate(
              `localStorage.setItem("theme", "light"); document.documentElement.dataset.theme = "dark"`,
            );
            await Bun.sleep(100);
            expect(await painted.evaluate(`localStorage.getItem("theme")`)).toBe("light");
          },
          limit(60_000),
        );
      });
      test("former catalog URLs forward to the built root", () => {
        expect(page("catalog/dashboard/Parts/box-parts/two")).toContain(
          'http-equiv="refresh" content="0; url=/dashboard/Parts/box-parts/two/"',
        );
        expect(page("catalog")).toContain('content="0; url=/"');
      });

      test("repository head and sidebar suppression reach the dashboard", () => {
        expect(page(statePath)).toContain('<meta name="fx-head" content="repository">');
        expect(styles(page(statePath))).toMatch(
          /#astrobook-sidebar,\s*astrobook-sidebar-resize-handle\s*\{\s*display:\s*none\s*!important/,
        );
      });

      describe("stylesheet sources for each catalog page", () => {
        const sheets = new Map<string, string>();
        beforeAll(() => {
          for (const path of [statePath, alonePath, ""]) sheets.set(path, styles(page(path)));
        });

        test.each([
          [statePath, ".fx-header{display:flex}"],
          [statePath, ".hw-catalog-bar{"],
          [statePath, ".box{color:teal}"],
          [alonePath, ".box{color:teal}"],
          ["", ".fx-header{display:flex}"],
          ["", ".hw-catalog-grid{"],
          ["", ".acme-ui{"],
        ])("includes %s stylesheet fragment %s", (path, fragment) => {
          expect(sheets.get(path)).toContain(fragment);
        });

        test.each([
          [alonePath, ".fx-header{"],
          [alonePath, "hw-catalog-bar"],
          [alonePath, "hw-catalog-nav"],
          [alonePath, "astrobook-sidebar,"],
          ["", ".box{"],
        ])("excludes %s stylesheet fragment %s", (path, fragment) => {
          expect(sheets.get(path)).not.toContain(fragment);
        });
      });
      describe("dashboard bar", () => {
        let bar: string;
        beforeAll(() => {
          bar = barOf(page(statePath));
        });
        test("the dashboard bar has the current header, navigation and theme control", () => {
          // A state's page carries the header above the bar, the current item marked as the place, not
          // the page.
          expect(
            bar.startsWith(
              '<div data-hw-catalog-top><header class="fx-header"><a href="/">Fx</a><div class="hw-header-nav hw-catalog-nav"><nav class="hw-header-nav" aria-label="Main" data-hw-catalogs><a class="hw-header-link" href="/">Site</a><a class="hw-header-link" href="/catalog/" aria-current="true">Fx</a><a class="hw-header-link" href="https://example.com/other/">Other</a><a class="hw-header-link" href="//example.com/far/">Far</a></nav></div></header></div><nav class="hw-catalog-bar"',
            ),
          ).toBe(true);
          expect(bar).toContain('<nav class="hw-catalog-bar" aria-label="Catalog">');
          expect(bar).toContain('<a href="/catalog/"><span aria-hidden="true">');
          expect(bar).toMatch(/Parts \/ <strong>Box parts<\/strong>/);
          expect(bar).toContain('<button type="button" data-hw-theme aria-pressed="false">');
        });

        test("the dashboard bar links to the standalone state and marks the current state", () => {
          expect(bar).toMatch(
            /<a class="hw-catalog-tool" href="\/stories\/Parts\/box-parts\/two\/">\s*Open this state alone\s*<\/a>/,
          );
          expect(bar).toContain('<ul aria-label="States">');
          expect(bar).toMatch(/href="\/dashboard\/Parts\/box-parts\/one\/">One/);
          expect(bar).toMatch(
            /href="\/dashboard\/Parts\/box-parts\/two\/" aria-current="page">Two/,
          );
          expect(bar).toContain("2 of 2");
        });

        test("the last state's arrows link backwards and disable Next", () => {
          expect(bar).toContain(
            '<a class="hw-catalog-step" rel="prev" href="/dashboard/Parts/box-parts/one/"',
          );
          expect(bar).toContain(
            '<button class="hw-catalog-step" type="button" disabled aria-label="Next state">',
          );
          expect(bar).not.toMatch(/<a(?![^>]*href)[^>]*>/);
        });

        test("the first state's arrows link forwards and disable Previous", () => {
          const first = barOf(page("dashboard/Parts/box-parts/one"));
          expect(first).toContain(
            '<button class="hw-catalog-step" type="button" disabled aria-label="Previous state">',
          );
          expect(first).toContain(
            '<a class="hw-catalog-step" rel="next" href="/dashboard/Parts/box-parts/two/"',
          );
          expect(first).not.toMatch(/<a(?![^>]*href)[^>]*>/);
        });
      });

      describe("the dashboard's long state menu", () => {
        let many: string;
        beforeAll(() => {
          many = barOf(page("dashboard/Parts/many-parts/block-image"));
        });
        test("the dashboard groups a long state list into a menu", () => {
          // Above 12 states a menu replaces the chips, grouped by a word three names share.
          expect(many).not.toContain("<ul");
          expect(many).toContain(
            '<optgroup label="Block"><option value="/dashboard/Parts/many-parts/block-code/">Block code</option><option value="/dashboard/Parts/many-parts/block-image/" selected>Block image</option>',
          );
          expect(many).toContain(
            '<optgroup label="Theme"><option value="/dashboard/Parts/many-parts/accent-theme/">Accent theme</option>',
          );
          expect(many).toContain(
            '</optgroup><option value="/dashboard/Parts/many-parts/angebot-ohne-preise/">Angebot ohne Preise</option>',
          );
        });

        test.each([
          [/many-parts\/density-on-pdf\/">Density on PDF</],
          [/">Folie 35 Eine Woche zum</],
          [/">In German</],
          [/">Mit impressum</],
          [/">Primary on night</],
          [/many-parts\/two-pd-fs\/">Two PDFs</],
          [/many-parts\/loading-git-hub\/">Loading GitHub</],
        ])("humanizes a state name as %s", (pattern) => {
          expect(many).toMatch(pattern);
        });
      });
      test("the parser inserts the bar only on a dashboard", () => {
        expect(page(statePath)).toContain("if (top) main.before(top);");
        expect(page("stories/Parts/box-parts/two")).not.toContain('id="hw-catalog-bar"');
        expect(home).not.toContain('id="hw-catalog-bar"');
      });

      test("server-only stories ship no hydrated bundle", () => {
        // `serverOnly`: no state's route keeps Astrobook's client:load branch, so no story module
        // ships to the browser.
        expect(globSync("_astro/*.stories.*", { cwd: dist })).toEqual([]);
      });

      test("the build serves public assets and copies only the selected asset paths", () => {
        expect(readFileSync(join(dist, "fx.txt"), "utf8")).toBe("fx\n");
        expect(readdirSync(join(dist, "assets")).sort()).toEqual(["logo.svg", "nested"]);
        expect(readFileSync(join(dist, "assets/nested/page.css"), "utf8")).toBe(
          "a {\n  color: red;\n}\n",
        );
        // A package path lands at that path, resolved through the package's exports.
        expect(readFileSync(join(dist, "@acme/fx/logos/logo.svg"), "utf8")).toBe(
          readFileSync(join(fixture, "assets/logo.svg"), "utf8"),
        );
      });

      test("the default home adds no Foundations group", () => {
        expect(home).not.toContain('id="foundations"');
      });
    });
    test(
      "an empty catalog keeps the lead and omits provenance",
      () => {
        // An app with no stories folder builds a home without the line that would count nothing.
        const empty = join(fixture, "empty");
        write(empty, {
          "astro.config.mjs":
            'import { catalog } from "../../../catalog/index.ts";\nexport default { integrations: [catalog({ product: "Fx", css: [], lead: "", header: { component: "../catalog/Header.astro" } })] };\n',
        });
        prepareBuild([], "empty");
        const emptyHome = readFileSync(join(empty, "dist", "index.html"), "utf8");
        expect(emptyHome).toContain('class="hw-catalog-lead"');
        expect(emptyHome).not.toContain("hw-catalog-provenance");
      },
      limit(60_000),
    );

    test(
      "a project Pages base prefixes the catalog navigation and former URLs",
      () => {
        prepareBuild(["--base", "/fx"]);
        const based = readFileSync(join(dist, "index.html"), "utf8");
        expect(based).toContain(
          '<header class="fx-header"><a href="/fx/">Fx</a><div class="hw-header-nav hw-catalog-nav"><nav class="hw-header-nav" aria-label="Main" data-hw-catalogs><a class="hw-header-link" href="/fx/">Site</a><a class="hw-header-link" href="/fx/catalog/" aria-current="page">Fx</a><a class="hw-header-link" href="https://example.com/other/">Other</a><a class="hw-header-link" href="//example.com/far/">Far</a></nav></div></header>',
        );
        expect(based).toContain('data-src="/fx/stories/Types/box-types/two/"');
        expect(page("catalog/stories/Types/box-types/two")).toContain(
          'url=/fx/stories/Types/box-types/two/"',
        );
      },
      limit(60_000),
    );

    test(
      "a base ending in /catalog leaves forwarding and public files to its host",
      () => {
        // A base ending in /catalog mounts the catalog under a host with its own home: no forwarding
        // pages and no public/, which the host serves.
        prepareBuild(["--base", "/catalog"]);
        const mountedHome = readFileSync(join(dist, "index.html"), "utf8");
        expect(mountedHome).toContain('data-src="/catalog/stories/Types/box-types/two/"');
        // Its home reads /catalog/ already: the current item links there, not to /catalog/catalog/.
        expect(mountedHome).toContain(
          '<a class="hw-header-link" href="/catalog/" aria-current="page">Fx</a>',
        );
        expect(page("dashboard/Parts/box-parts/two")).toContain(
          '<a href="/catalog/"><span aria-hidden',
        );
        expect(readdirSync(dist)).not.toContainEqual(matchingText(/^(?:catalog|fx\.txt)$/));
      },
      limit(60_000),
    );

    test(
      "an explicit outDir is kept",
      () => {
        // An outDir the config sets stays; only Astro's default moves to the repository's dist/.
        const custom = join(fixture, "catalog", "custom");
        prepareBuild(["--outDir", "./custom"]);
        expect(existsSync(join(custom, "index.html"))).toBe(true);
      },
      limit(60_000),
    );

    test.each([
      ["ignore", ""],
      ["always", "/"],
    ])(
      "file-format pages link with trailingSlash %s",
      (slash, end) => {
        const files = join(fixture, "catalog", "files.config.mjs");
        writeFileSync(
          files,
          `import config from "./astro.config.mjs";\nexport default { ...config, trailingSlash: "${slash}", build: { format: "file" } };\n`,
        );
        try {
          prepareBuild(["--config", "files.config.mjs"]);
          expect(page("")).toContain(
            `<li><a href="/dashboard/Parts/box-parts/two${end}">Box parts</a>`,
          );
        } finally {
          rmSync(files);
        }
      },
      limit(60_000),
    );
    describe("a catalog opened from disk", () => {
      let onDisk: string;
      const at = (path: string) => pathToFileURL(join(dist, path)).href;
      beforeAll(() => {
        // A build with a file-URL assetsPrefix is opened from disk: every link to a page or file of the
        // build names its file by file URL, the home's frames, a copied file and a state menu's options
        // included; a link outside the build stays, and no page forwards from /catalog/.
        const disk = join(fixture, "catalog", "disk.config.mjs");
        writeFileSync(
          disk,
          `import config from "./astro.config.mjs";\nexport default { ...config, build: { assetsPrefix: ${JSON.stringify(pathToFileURL(`${dist}/`).href)} } };\n`,
        );
        prepareBuild(["--config", "disk.config.mjs"]);
        onDisk = readFileSync(join(dist, "index.html"), "utf8");
        rmSync(disk);
      }, limit(60_000));

      test.each([
        [
          "the story frame",
          () => `<iframe data-src="${at("stories/Types/box-types/two/index.html")}"`,
        ],
        [
          "the dashboard link",
          () => `<li><a href="${at("dashboard/Parts/box-parts/two/index.html")}">Box parts</a>`,
        ],
        ["the catalog home", () => `<a href="${at("index.html")}">Fx</a>`],
        [
          "the current header link",
          () => `<a class="hw-header-link" href="${at("index.html")}" aria-current="page">Fx</a>`,
        ],
        ["the external header link", () => 'href="https://example.com/other/"'],
        ["the icon", () => `<link rel="icon" href="${at("assets/logo.svg")}">`],
      ])("links to %s by file URL", (_, expected) => {
        expect(onDisk).toContain(expected());
      });

      test("links to a standalone state and a menu option by file URL", () => {
        expect(onDisk).not.toMatch(/\s(href|src|data-src)="\/(?!\/)/);
        expect(page(statePath)).toContain(
          `href="${at("stories/Parts/box-parts/two/index.html")}">Open this state alone`,
        );
        expect(page("dashboard/Parts/many-parts/block-image")).toContain(
          `<option value="${at("dashboard/Parts/many-parts/block-code/index.html")}">Block code</option>`,
        );
      });

      test("does not publish a canonical link or old /catalog redirects", () => {
        expect(onDisk).not.toContain('rel="canonical"');
        expect(existsSync(join(dist, "catalog"))).toBe(false);
      });
    });
    test(
      "rejects a redirect that takes over the catalog home",
      () => {
        const redirecting = join(fixture, "catalog", "redirecting.config.mjs");
        writeFileSync(
          redirecting,
          'import config from "./astro.config.mjs";\nexport default { ...config, redirects: { "/": "/x/" } };\n',
        );
        const refused = build(["--config", "redirecting.config.mjs"]);
        expect(refused.status).not.toBe(0);
        expect(`${refused.stdout}${refused.stderr}`).toContain("`redirects` leaves out");
        rmSync(redirecting);
      },
      limit(60_000),
    );

    test(
      "refuses to copy a file omitted from a package's exports",
      () => {
        const unexported = join(fixture, "catalog", "unexported.config.mjs");
        writeFileSync(
          unexported,
          'import config from "./astro.config.mjs";\nimport { catalog } from "../../../catalog/index.ts";\nexport default { ...config, integrations: [catalog({ product: "Fx", css: [], lead: "", copy: ["@acme/fx/assets/skip.txt"] })] };\n',
        );
        const missing = build(["--config", "unexported.config.mjs"]);
        expect(`${missing.stdout}${missing.stderr}`).toContain(
          "catalog copy: @acme/fx/assets/skip.txt is no file in the exports of @acme/fx",
        );
        rmSync(unexported);
      },
      limit(60_000),
    );

    test(
      "rejects a current navigation item that does not exist",
      () => {
        const misnamed = join(fixture, "catalog", "misnamed.config.mjs");
        writeFileSync(
          misnamed,
          'import config from "./astro.config.mjs";\nimport { catalog } from "../../../catalog/index.ts";\nexport default { ...config, integrations: [catalog({ product: "Fx", css: [], lead: "", nav: { items: [{ name: "Fx", href: "/" }], current: "Fxx" } })] };\n',
        );
        const misnamedBuild = build(["--config", "misnamed.config.mjs"]);
        expect(misnamedBuild.status).not.toBe(0);
        expect(`${misnamedBuild.stdout}${misnamedBuild.stderr}`).toContain(
          'catalog nav: current "Fxx" names no item',
        );
        rmSync(misnamed);
      },
      limit(60_000),
    );

    const variant = (name: string, options: string) => {
      const file = join(fixture, "catalog", `${name}.config.mjs`);
      writeFileSync(
        file,
        `import config from "./astro.config.mjs";\nimport { catalog } from "../../../catalog/index.ts";\nexport default { ...config, integrations: [catalog({ product: "Fx", css: [], lead: "", header: { component: "./Header.astro" }, ${options} })] };\n`,
      );
      const result = build(["--config", `${name}.config.mjs`]);
      rmSync(file);
      return result;
    };
    test(
      "dashboard CSS replaces regular story CSS on the dashboard only",
      () => {
        const dash = join(fixture, "catalog", "dash.css");
        writeFileSync(dash, ".dash{color:red}\n");
        prepareVariant("dashed", 'css: ["./fx.css"], dashboardCss: ["./dash.css"]');
        const dashCss = styles(page("dashboard/Parts/box-parts/two"));
        expect(dashCss).toContain(".dash{color:red}");
        expect(dashCss).not.toContain(".box{");
        expect(styles(page("stories/Parts/box-parts/two"))).toContain(".box{color:teal}");
        rmSync(dash);
      },
      limit(60_000),
    );

    test(
      "focus-ring class can be used in a catalog without brand",
      () => {
        // Without brand, hw-focus-ring in `htmlClass` loads no focus ring and fails no build.
        expect(variant("ringless", 'htmlClass: ["hw-focus-ring"]').status).toBe(0);
      },
      limit(60_000),
    );

    test(
      "rejects a preview size for an unknown story group",
      () => {
        // A `previewSize` key naming no group fails the build by name: a renamed group would fall back
        // to the small fitted view unseen.
        const stale = variant("stale", "previewSize: { Parts: [1, 1], Pieces: [1440, 900] }");
        expect(stale.status).not.toBe(0);
        expect(`${stale.stdout}${stale.stderr}`).toContain(
          'catalog previewSize: "Pieces" names no story group (Parts, Types)',
        );
      },
      limit(60_000),
    );

    test(
      "rejects a configured preview state absent from all stories",
      () => {
        // A `previewStates` entry naming no story's state fails the build by name: a renamed state
        // would leave every tile on another state unseen.
        const unknown = variant("unknown", 'previewStates: ["two", "gone"]');
        expect(unknown.status).not.toBe(0);
        expect(`${unknown.stdout}${unknown.stderr}`).toContain(
          'catalog previewStates: "gone" names no story\'s state',
        );
      },
      limit(60_000),
    );

    test(
      "themeToggle false disables the catalog's theme and control",
      () => {
        prepareVariant("light", "themeToggle: false");
        expect(page("dashboard/Parts/box-parts/two")).not.toContain(
          '<button type="button" data-hw-theme',
        );
        expect(root(page("dashboard/Parts/box-parts/two"))).toBe("{}");
      },
      limit(60_000),
    );

    test(
      "a configured site makes canonical URLs absolute under the base",
      () => {
        prepareBuild(["--site", "https://fx.example", "--base", "/fx"]);
        expect(page("stories/Parts/box-parts/two")).toContain(
          '<link rel="canonical" href="https://fx.example/fx/dashboard/Parts/box-parts/two/"',
        );
        expect(page("")).toContain('<link rel="canonical" href="https://fx.example/fx/"');
      },
      limit(60_000),
    );

    test(
      "a catalog without brand keeps the repository favicon and typography",
      () => {
        // Where the repository resolves brand, every page carries brand's favicon ahead of the
        // repository's head, whose own link then wins; without brand the shell writes none.
        prepareBuild();
        expect(links(page(""), "icon")).toEqual(["/assets/logo.svg"]);
        // Without brand the bar reads the repository's own --text-ui.
        const brandless = globSync("**/*.{css,html}", { cwd: dist })
          .map((f) => readFileSync(join(dist, f), "utf8"))
          .join("");
        const bar = brandless.match(/\.hw-catalog-bar\{[^}]*\}/);
        assert(bar, "the catalog bar stylesheet");
        expect(bar[0]).toContain(
          "font:500 1rem var(--font-sans);font-size:var(--text-ui);line-height:var(--text-ui--line-height);",
        );
        expect(brandless).not.toContain("brand-value");
      },
      limit(60_000),
    );

    describe("a custom catalog home and Foundations", () => {
      let catalogDir: string, homed: string, ownHome: string, folder: string;
      beforeAll(() => {
        catalogDir = join(fixture, "catalog");
        homed = join(catalogDir, "homed.config.mjs");
        ownHome = join(catalogDir, "OwnHome.astro");
        folder = join(catalogDir, "stories", "Foundations");
      });
      afterAll(() => {
        for (const path of [folder, homed, ownHome]) rmSync(path, { recursive: true, force: true });
      });
      const ownHomeWith = (body: string) =>
        write(catalogDir, {
          "homed.config.mjs":
            'import config from "./astro.config.mjs";\nimport { catalog } from "../../../catalog/index.ts";\nexport default { ...config, compressHTML: false, integrations: [catalog({ product: "Fx", css: [], lead: "", header: { component: "./Header.astro" }, home: "./OwnHome.astro" })] };\n',
          "OwnHome.astro": `---\nimport Home from "../../../catalog/Home.astro";\n---\n\n<Home>${body}</Home>\n`,
        });
      test(
        "adds a Foundations group when the custom home has content",
        () => {
          ownHomeWith("<p>Tokens</p>");
          prepareBuild(["--config", "homed.config.mjs"]);
          expect(readFileSync(join(dist, "index.html"), "utf8")).toContain('id="foundations"');
        },
        limit(60_000),
      );

      describe("beside a stories group of the same name", () => {
        beforeAll(() => {
          write(folder, {
            "Tokens.stories.js":
              'import Box from "../../Box.astro";\n\nexport default { component: Box };\nexport const One = { args: { label: "one" } };\n',
          });
        });

        test(
          "refuses two groups that resolve to the same anchor",
          () => {
            ownHomeWith("<p>Tokens</p>");
            const twice = build(["--config", "homed.config.mjs"]);
            expect(twice.status).not.toBe(0);
            expect(`${twice.stdout}${twice.stderr}`).toContain(
              'catalog: the groups "Foundations" and "Foundations" both draw as #foundations',
            );
          },
          limit(60_000),
        );

        test(
          "a whitespace-and-comment home leaves just the story group",
          () => {
            ownHomeWith("\n  <!-- none yet -->\n");
            prepareBuild(["--config", "homed.config.mjs"]);
            const folderOnly = readFileSync(join(dist, "index.html"), "utf8");
            expect(folderOnly.match(/id="foundations"/g)).toHaveLength(1);
            expect(folderOnly).not.toContain('class="hw-catalog-text"');
          },
          limit(60_000),
        );
      });
    });
    describe("with brand installed", () => {
      let brand: string, navless: string;
      beforeAll(() => {
        brand = join(fixture, "node_modules", "@hackersandwizards", "brand");
        navless = join(fixture, "catalog", "navless.config.mjs");
        write(brand, {
          "package.json": JSON.stringify({
            exports: {
              "./catalogs.json": "./expert/catalogs.json",
              "./tokens.json": "./generated/tokens.json",
              "./logos/*": "./logos/*",
              "./header.css": "./header.css",
              "./layers.css": "./tokens/layers.css",
              "./night.css": "./night.css",
              "./elements/*": "./elements/*",
              "./expert/components/*": "./expert/components/*",
            },
          }),
          "logos/favicon.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>',
          // Over Vite's 4 KB inlining limit, so `?url` gives a file as with brand's own logo.
          "logos/lockup-screen.svg": `<svg xmlns="http://www.w3.org/2000/svg"><!--${"x".repeat(5000)}--></svg>`,
          "logos/night-logo.svg": `<svg xmlns="http://www.w3.org/2000/svg"><!--${"y".repeat(5000)}--></svg>`,
          "header.css": "",
          "tokens/layers.css": "@layer properties, theme, base, components, utilities;\n",
          "night.css": "",
          "elements/focus.css": ".hw-focus-ring :focus-visible{outline:3px solid purple}\n",
          "expert/components/ThemeToggle.astro":
            '<button id="theme-toggle" class="hw-header-link" data-icon type="button">T</button>\n',
          "expert/components/AppHeader.astro":
            '---\nimport lockup from "../../logos/lockup-screen.svg?url";\nimport night from "../../logos/night-logo.svg?url";\n---\n\n<header class="hw-header"><img class="hw-header-logo" src={lockup} alt="" /><img src={night} alt="" loading="lazy" /><slot /></header>\n',
          "expert/catalogs.json": JSON.stringify([
            { name: "Other", href: "https://example.com/other/" },
            { name: "Fx", href: "https://example.com/fx/" },
          ]),
          // Values none of the shell's own: each var() naming one takes it as its fallback.
          "generated/tokens.json": JSON.stringify({
            tokens: {
              "--container-measure": "31em",
              "--text-page": "1.7rem",
              "--spacing-app-header": "calc(var(--spacing-strip) + 2rem)",
              "--spacing-strip": "5px",
              "--radius-pill": "77px",
              "--text-ui": "0.9rem",
              "--text-ui--line-height": "1.55",
            },
          }),
        });
        writeFileSync(
          navless,
          'import config from "./astro.config.mjs";\nimport { catalog } from "../../../catalog/index.ts";\nexport default { ...config, integrations: [catalog({ product: "Fx", css: [], lead: "" })] };\n',
        );
      });
      afterAll(() => {
        rmSync(navless, { force: true });
        rmSync(join(fixture, "node_modules"), { recursive: true, force: true });
      });

      describe("using the brand header", () => {
        let branded: string, brandedState: string, sheets: string;
        beforeAll(() => {
          prepareBuild(["--config", "navless.config.mjs"]);
          branded = readFileSync(join(dist, "index.html"), "utf8");
          sheets = [
            branded,
            ...globSync("**/*.css", { cwd: dist }).map((f) => readFileSync(join(dist, f), "utf8")),
          ]
            .join("")
            .replace(/,\s+/g, ",");
          brandedState = readFileSync(
            join(dist, "dashboard/Parts/box-parts/two/index.html"),
            "utf8",
          );
        }, limit(60_000));
        test.each([
          "var(--container-measure,31em)",
          "var(--text-page,1.7rem)",
          "var(--spacing-app-header,calc(var(--spacing-strip,5px) + 2rem))",
          "var(--radius-pill,77px)",
        ])("uses %s as a brand fallback", (fallback) => {
          expect(sheets).toContain(fallback);
        });

        test("uses the unscaled brand UI step", () => {
          // The bar's size is brand's unscaled UI step.
          expect(sheets).toMatch(
            /\.hw-catalog-bar\{[^}]*font:500 1rem var\(--font-sans\);[^}]*font-size:\.9rem;line-height:1\.55;/,
          );
          expect(sheets).not.toContain("brand-value");
        });

        test("the brand header uses its layer order and supplies catalog navigation", () => {
          // brand's layer order follows the ground's.
          expect(branded).toContain(
            "<style>@layer hw-catalog-ground;@layer properties, theme, base, components, utilities;@layer hw-catalog-ground{",
          );
          expect(branded).toContain(
            '<nav class="hw-header-nav" aria-label="Main" data-hw-catalogs><a class="hw-header-link" href="https://example.com/other/">Other</a><a class="hw-header-link" href="/catalog/" aria-current="page">Fx</a></nav>',
          );
        });

        test.each([["home"], ["dashboard"]])(
          "%s gets brand's theme switch and focus class",
          (kind) => {
            const pages = new Map([
              ["home", branded],
              ["dashboard", brandedState],
            ]);
            const html = pages.get(kind);
            assert(html, kind);
            expect(html).toMatch(/<\/nav><button id="theme-toggle"[^>]*>T<\/button><\/div>/);
            expect(root(html)).toContain('"hwNight":""');
            expect(html).toContain('classList.add(...["hw-focus-ring"])');
          },
        );

        test("the branded dashboard does not add a second theme switch", () => {
          expect(brandedState).not.toContain('<button type="button" data-hw-theme');
        });
        describe("a streamed dashboard response", () => {
          let slow: ReturnType<typeof Bun.serve>;
          let browsing: Awaited<ReturnType<typeof browse>>;
          const order: string[] = [];
          let release = () => {};
          beforeAll(async () => {
            // A state's page holds its header in a <template> the preload scanner skips and puts it into
            // <main> as the parser reaches it. The head's script asks for the logo before the rest of the
            // document arrives, and leaves a logo marked lazy to the browser. The server holds the rest
            // until the logo is whole in the page, 8 s at most: a lazy logo asked for in the same loop
            // has reached the server by then, and a loaded machine cannot reorder the two.
            const released = new Promise<void>((done) => (release = done));
            slow = Bun.serve({
              port: 0,
              hostname: "127.0.0.1",
              async fetch(req) {
                const { pathname } = new URL(req.url);
                order.push(pathname);
                const path = join(dist, decodeURIComponent(pathname));
                if (!pathname.endsWith("/")) return new Response(Bun.file(path));
                const html = readFileSync(join(path, "index.html"), "utf8");
                const cut = html.indexOf("</head>");
                return new Response(
                  new ReadableStream({
                    async start(stream) {
                      stream.enqueue(new TextEncoder().encode(html.slice(0, cut)));
                      await Promise.race([released, Bun.sleep(8000)]);
                      order.push("rest sent");
                      stream.enqueue(new TextEncoder().encode(html.slice(cut)));
                      stream.close();
                    },
                  }),
                  { headers: { "content-type": "text/html; charset=utf-8" } },
                );
              },
            });
            browsing = await browse(`${slow.url}dashboard/Parts/box-parts/two/`);
          }, limit(60_000));
          afterAll(() => {
            browsing?.close();
            void slow?.stop(true);
          });
          test(
            "preloads the header logo in the head, leaving the lazy image until the rest",
            async () => {
              await browsing.until(
                `performance.getEntriesByType("resource").some((e) => e.name.includes("lockup-screen"))`,
              );
              release();
              await browsing.until(`document.querySelector("img.hw-header-logo")?.complete`);
              expect(order).toContain("rest sent");
              const early = order.slice(0, order.indexOf("rest sent")).join();
              expect(early).toContain("lockup-screen");
              expect(early).not.toContain("night-logo");
            },
            limit(60_000),
          );
        });
      });
      test(
        "themeToggle false omits both brand and primary theme controls",
        () => {
          // `htmlClass` holding brand's hw-focus-ring loads brand's focus ring on every page; without
          // the class no page loads it. A `themeToggle` of false leaves brand's switch out of the
          // header and offers the bar's none either.
          prepareVariant("unswitched", "themeToggle: false");
          expect(page("")).not.toContain('id="theme-toggle"');
          expect(page("dashboard/Parts/box-parts/two")).not.toContain(
            '<button type="button" data-hw-theme',
          );
        },
        limit(60_000),
      );

      const ring = ".hw-focus-ring :focus-visible{outline:3px solid purple}";
      describe.each([
        ["ringoff", "htmlClass: []", withoutText(ring)],
        ["ringed", 'htmlClass: ["hw-focus-ring"]', containingText(ring)],
      ] as const)("%s focus styling", (name, options, expected) => {
        beforeAll(() => {
          prepareVariant(name, options);
        }, limit(60_000));
        test.each([[""], [statePath], [alonePath]])("applies to /%s", (path) => {
          expect(styles(page(path))).toEqual(expected);
        });
      });
      test(
        "an explicit focus.css is loaded once before the other story CSS",
        () => {
          prepareVariant(
            "ringtwice",
            'css: ["./fx.css", "@hackersandwizards/brand/elements/focus.css"], htmlClass: ["hw-focus-ring"]',
          );
          const alone = styles(page("stories/Parts/box-parts/two"));
          expect(alone.split(ring)).toHaveLength(2);
          expect(alone.indexOf(ring)).toBeLessThan(alone.indexOf(".box{color:teal}"));
        },
        limit(60_000),
      );

      describe("brand's favicon", () => {
        beforeAll(() => {
          prepareBuild();
        }, limit(60_000));

        test.each([[""], [alonePath]])(
          "is inserted ahead of the repository icon on /%s",
          (path) => {
            const [icon, ...others] = links(page(path), "icon");
            expect(icon).toMatch(/^\/_astro\/favicon\..*\.svg$/);
            expect(others).toEqual(["/assets/logo.svg"]);
          },
        );
      });
      test(
        "rejects brand older than the focus room token",
        () => {
          // The shell's type sizes are brand's tokens.json steps (brand v2.5.0), the focus ring's room is
          // brand's --hw-focus-room (v2.10.0).
          const brandPkg = join(brand, "package.json");
          const original = readFileSync(brandPkg, "utf8");
          let older: ReturnType<typeof build>;
          try {
            writeFileSync(brandPkg, JSON.stringify({ ...JSON.parse(original), version: "2.9.0" }));
            older = build();
          } finally {
            writeFileSync(brandPkg, original);
          }
          expect(older.status).not.toBe(0);
          expect(older.stdout + older.stderr).toContain(
            "needs @hackersandwizards/brand v2.10.0 or later, installed is v2.9.0",
          );
        },
        limit(60_000),
      );
    });
    describe("alongside a repository's own pages", () => {
      let src: string, pages: string;
      const head = (body: string) =>
        `<html lang="en"><head><title>t</title>${body}</head><body></body></html>\n`;
      beforeAll(() => {
        src = join(fixture, "catalog", "src");
        pages = join(src, "pages");
        mkdirSync(join(pages, "catalog"), { recursive: true });
        writeFileSync(join(pages, "own.astro"), head(""));
        writeFileSync(join(pages, "kept.astro"), head('<meta name="robots" content="index">'));
        writeFileSync(
          join(pages, "raw.html.ts"),
          'export const GET = () => new Response("<html><head></head></html>");\n',
        );
        // An endpoint whose page should not be indexed writes its own tag.
        writeFileSync(
          join(pages, "tagged.html.ts"),
          `export const GET = () => new Response('<html><head><meta name="robots" content="noindex"></head></html>');\n`,
        );
      });
      afterAll(() => {
        rmSync(src, { recursive: true, force: true });
      });
      afterEach(() => {
        for (const file of ["headless.astro", "catalog/index.astro"])
          rmSync(join(pages, file), { force: true });
      });
      describe("robots policy in a build with its own pages and endpoints", () => {
        beforeAll(() => {
          prepareBuild();
        }, limit(60_000));

        test("a regular page keeps its head without a robots tag", () => {
          const html = page("own");
          expect(html).toContain("<head><title>");
          expect(html).not.toMatch(robots);
        });

        test("an explicit robots index tag is preserved", () => {
          const html = page("kept");
          expect(html).toMatch(robots);
          expect(html).toContain('<meta name="robots" content="index">');
          expect(html).not.toContain("noindex");
        });

        test.each([
          ["tagged.html", '<html><head><meta name="robots" content="noindex"></head></html>'],
          ["raw.html", "<html><head></head></html>"],
        ])("leaves the endpoint %s byte-for-byte", (file, html) => {
          expect(readFileSync(join(dist, file), "utf8")).toBe(html);
        });
      });

      test(
        "accepts a page with no head and adds no robots tag",
        () => {
          writeFileSync(join(pages, "headless.astro"), "<p>no head</p>\n");
          prepareBuild();
          expect(page("headless")).toContain("no head");
          expect(page("headless")).not.toMatch(robots);
        },
        limit(60_000),
      );

      test(
        "keeps an explicit /catalog route beside a catalog at the root",
        () => {
          writeFileSync(join(pages, "catalog", "index.astro"), head("<p>site catalog page</p>"));
          prepareBuild();
          expect(page("catalog")).toContain("site catalog page");
          expect(page("")).toContain(
            '<a class="hw-header-link" href="/" aria-current="page">Fx</a>',
          );
        },
        limit(60_000),
      );

      describe("the site with its own home", () => {
        beforeAll(() => {
          // A site with a home page of its own keeps the catalog at /catalog/; no page gets a robots tag.
          writeFileSync(join(pages, "index.astro"), head("<p>site home</p>"));
          writeFileSync(join(pages, "catalog", "extra.astro"), head(""));
          prepareBuild();
        }, limit(60_000));
        afterAll(() => {
          rmSync(join(pages, "index.astro"), { force: true });
          rmSync(join(pages, "catalog", "extra.astro"), { force: true });
        });

        test("puts the catalog under /catalog", () => {
          expect(page("")).toContain("site home");
          expect(page("catalog")).toContain("fx catalog/stories");
          expect(page("catalog/dashboard/Parts/box-parts/two")).toContain('href="/catalog/"');
        });
        test.each([[""], ["own"], ["catalog/extra"]])(
          "does not add a robots tag to /%s",
          (path) => {
            expect(page(path)).not.toMatch(robots);
          },
        );
      });
    });
    test(
      "CI rejects a Git LFS pointer in the catalog's copied inputs",
      () => {
        // In CI a copied file still a Git LFS pointer fails the build; locally it passes.
        const ci = build([], { CI: "true" });
        expect(ci.status).not.toBe(0);
        expect(`${ci.stdout}${ci.stderr}`).toContain(
          "catalog copy: still Git LFS pointers: assets/nested/lfs.woff2",
        );
      },
      limit(60_000),
    );
  });

  // A repository's head sets attributes on <html> and runs page scripts: Astrobook's client router
  // swaps pages in place, which drops both until a reload.
  describe("the catalog development server", () => {
    let src: string;
    let server: Awaited<ReturnType<(typeof import("../lib/serve.ts"))["serve"]>>;
    beforeAll(async () => {
      const { serve } = await import("../lib/serve.ts");
      // Modules at paths a forward would take, as a site whose Astro root holds catalog/ serves its
      // catalog/Head.astro and catalog/stories/ under the base /catalog.
      for (const dir of ["fx", "catalog/stories"]) {
        mkdirSync(join(fixture, "catalog", dir), { recursive: true });
        writeFileSync(join(fixture, "catalog", dir, "mod.css"), "a {\n  color: red;\n}\n");
      }
      // A page of the site's own at /catalog/, written before dev starts: dev reads no page added
      // under node_modules, where the copy lies.
      src = join(fixture, "catalog", "src");
      mkdirSync(join(src, "pages", "catalog"), { recursive: true });
      writeFileSync(join(src, "pages", "catalog", "index.astro"), "<p>site catalog page</p>\n");
      write(join(fixture, "catalog"), {
        "virtual.config.mjs": `import config from "./astro.config.mjs";
export default { ...config, vite: { plugins: [{
  name: "fixture-virtual",
  enforce: "post",
  resolveId: (id) => id === "virtual:fixture" ? "\\0constructor" : undefined,
  load: (id) => id === "\\0constructor" ? 'export default "from the fixture plugin";' : undefined,
}] } };`,
        "src/pages/virtual.astro":
          '---\nimport value from "virtual:fixture";\n---\n<p>{value}</p>\n',
      });
      // ASTRO_DEV_BACKGROUND=1, as the dev script in docs/catalog.md: under an agent astro dev otherwise moves
      // into the background and resolves --root from inside the folder.
      // Astro disables its dev server middleware when the child inherits VITEST from the worker.
      server = await serve(
        [
          "sh",
          "-c",
          `unset VITEST && cd '${fixture}' && exec '${astro}' dev --root catalog --config virtual.config.mjs --base /fx --host $HOST --port $PORT`,
        ],
        { env: { ASTRO_DEV_BACKGROUND: "1" }, timeoutMs: 30_000 },
      );
    }, limit(90_000));
    afterAll(() => {
      server?.stop();
      rmSync(src, { recursive: true, force: true });
    });

    test.each([["/assets/logo.svg"], ["/@acme/fx/logos/logo.svg"]])(
      "serves the copied SVG %s",
      async (path) => {
        const result = await fetch(`${server.url}${path}`);
        expect({ status: result.status, contentType: result.headers.get("content-type") }).toEqual({
          status: 200,
          contentType: "image/svg+xml",
        });
      },
      limit(90_000),
    );

    test.each<{
      path: string;
      contentType: string;
      body: string;
      files: Record<string, string>;
    }>([
      {
        path: "/assets/nested/page.css",
        contentType: "text/css",
        body: "a {\n  color: red;\n}\n",
        files: {},
      },
      {
        path: "/assets/nested/data.constructor",
        contentType: "application/octet-stream",
        body: "own file",
        files: { "assets/nested/data.constructor": "own file" },
      },
    ])(
      "serves $path with its MIME type and original bytes",
      async ({ path, contentType, body, files }) => {
        write(fixture, files);
        const result = await fetch(`${server.url}${path}`);
        expect({
          contentType: result.headers.get("content-type"),
          body: await result.text(),
        }).toEqual({ contentType, body });
      },
      limit(90_000),
    );

    test(
      "serves page modules from other Vite plugins",
      async () => {
        const result = await fetch(`${server.url}/virtual/`);
        expect({ status: result.status, body: await result.text() }).toEqual({
          status: 200,
          body: containingText("from the fixture plugin"),
        });
      },
      limit(90_000),
    );

    test(
      "leaves an uncopied asset unavailable",
      async () => {
        expect((await fetch(`${server.url}/assets/skip.txt`)).status).toBe(404);
      },
      limit(90_000),
    );

    test(
      "a second copy glob finds an asset that appeared after the first fetch",
      async () => {
        const existing = await fetch(`${server.url}/assets/logo.svg`);
        expect(existing.status).toBe(200);
        writeFileSync(join(fixture, "assets", "late.svg"), "<svg/>");
        expect((await fetch(`${server.url}/assets/late.svg`)).status).toBe(200);
      },
      limit(90_000),
    );

    test(
      "a state's page has its own title in dev",
      async () => {
        expect(
          await (await fetch(`${server.url}/fx/dashboard/Parts/box-parts/one/`)).text(),
        ).toContain("<title>Box parts: One – Fx catalog</title>");
      },
      limit(90_000),
    );

    test(
      "links to the installed repository's dashboard in the local hub",
      async () => {
        expect(await (await fetch(`${server.url}/`)).text()).toMatch(
          /<a class="hw-header-link" href="http:\/\/admin\.localhost:4329\/scaffolding\/dashboard"[^>]*><span aria-hidden="true"[^>]*>←&nbsp;<\/span>Admin hub<\/a>/,
        );
      },
      limit(90_000),
    );

    test.each([
      ["/catalog/dashboard/Parts/box-parts/two?x", "/dashboard/Parts/box-parts/two?x"],
      ["/fx/catalog/", "/catalog/"],
      ["/catalog/stories/%E2%82%AC", "/stories/%E2%82%AC"],
      ["/fx//evil.example/x", "/evil.example/x"],
    ])(
      "redirects %s to %s",
      async (old, to) => {
        const result = await fetch(`${server.url}${old}`, { redirect: "manual" });
        expect([result.status, result.headers.get("location")]).toEqual([307, to]);
      },
      limit(90_000),
    );

    test.each([["/fx/mod.css"], ["/catalog/stories/mod.css"]])(
      "serves the module %s where it lives",
      async (path) => {
        expect((await fetch(`${server.url}${path}`, { redirect: "manual" })).status).toBe(200);
      },
      limit(90_000),
    );

    test(
      "does not redirect the site's own path under /catalog",
      async () => {
        expect(
          (await fetch(`${server.url}/catalog/print/`, { redirect: "manual" })).status,
        ).not.toBe(307);
      },
      limit(90_000),
    );

    test(
      "serves the repository's page at /catalog",
      async () => {
        const result = await fetch(`${server.url}/catalog/`, { redirect: "manual" });
        expect(result.status).toBe(200);
        expect(await result.text()).toContain("site catalog page");
      },
      limit(90_000),
    );

    test(
      "clicking a dashboard bar link fully loads the next document",
      async () => {
        const page = await browse(`${server.url}/dashboard/Parts/box-parts/two`);
        try {
          const { evaluate, until } = page;
          await until(`document.readyState === "complete" && !!document.body.dataset.fxRan`);
          await evaluate(
            `document.querySelector('.hw-catalog-bar a[href$="/box-parts/one/"]').click()`,
          );
          await until(`location.pathname.endsWith("/one/") && document.readyState === "complete"`);
          await new Promise((r) => setTimeout(r, 500));
          const after = await evaluate(
            `JSON.stringify([document.documentElement.dataset.fxHead, document.documentElement.dataset.hwScale, document.body.dataset.fxRan, !!document.querySelector("main .hw-catalog-bar"), document.body.dataset.fxBar])`,
          );
          expect(JSON.parse(String(after))).toEqual([
            "repository",
            "screen",
            "/dashboard/Parts/box-parts/one/",
            true,
            // The story's own inline script found the bar: it stood above the story from the start.
            "above",
          ]);
        } finally {
          page.close();
        }
      },
      limit(90_000),
    );

    test(
      "the right arrow changes states unless the story handled it",
      async () => {
        const page = await browse(`${server.url}/dashboard/Parts/box-parts/one/`);
        try {
          const { evaluate, until } = page;
          await until(`document.readyState === "complete" && !!document.body.dataset.fxRan`);
          await evaluate(
            `window.addEventListener("keydown", (e) => e.preventDefault(), { once: true }); document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }))`,
          );
          await Bun.sleep(500);
          expect(String(await evaluate("location.pathname")).endsWith("/one/")).toBe(true);
          await evaluate(
            `document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }))`,
          );
          await until(`location.pathname.endsWith("/two/") && document.readyState === "complete"`);
        } finally {
          page.close();
        }
      },
      limit(90_000),
    );
  });

  // 40 tiles, each framing a page whose spec text sits above the element it marks as its preview.
  describe("catalog tile frames", () => {
    let server: ReturnType<typeof Bun.serve>;
    let page: Awaited<ReturnType<typeof browse>>;
    const asked: string[] = [];
    const failed: string[] = [];
    let near: number, paint: number, firstFrame: number;
    let tiles: Record<string, number | string>[];
    let scrolled: { asked: string[]; failed: string[] };
    let inline: { count: number; hasSource: unknown; failed: string[] };
    let hidden: unknown, hiddenRequests: number;
    beforeAll(async () => {
      const { renderCatalog } = await import("../catalog/render.ts");
      const shellCss = brandFallbacks(
        readFileSync(join(import.meta.dirname, "..", "catalog", "catalog.css"), "utf8"),
        BRAND_TOKENS,
      );
      // An even tile marks a full-width wrapper of its own ground around a smaller box, an odd one a
      // box with a ground of its own.
      const box =
        '<span class="box" style="display:inline-block;width:200px;height:100px;background:rgb(1, 2, 3)">x</span>';
      const story = (i: number) =>
        `<!doctype html><html style="background:#fff"><body><main><p class="spec">Spec text</p>${
          i % 2
            ? box.replace('class="box"', 'class="box" data-hw-preview')
            : `<div data-hw-preview><div>${box}</div></div>`
        }</main></body></html>`;
      const home = (path: string, srcdoc: boolean) =>
        `<!doctype html><html><head><style>${shellCss}</style></head><body>${renderCatalog({
          title: "t",
          lead: "l",
          provenance: "p",
          groups: [
            {
              name: "Parts",
              items: Array.from({ length: 40 }, (_, i) => ({
                name: `x${i}`,
                href: `/x${i}`,
                frame: `/${path}/${i}`,
                frameSrcdoc: srcdoc,
              })),
            },
          ],
        })}</body></html>`;
      server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(req) {
          const { pathname } = new URL(req.url);
          asked.push(pathname);
          const html = { headers: { "Content-Type": "text/html" } };
          if (pathname === "/home") return new Response(home("story", false), html);
          if (pathname === "/inline") return new Response(home("deny", true), html);
          // A site that refuses to be framed, as one sending X-Frame-Options DENY.
          const deny = pathname.startsWith("/deny/");
          return new Response(story(Number(pathname.split("/").pop())), {
            headers: { ...html.headers, ...(deny && { "X-Frame-Options": "DENY" }) },
          });
        },
      });
      page = await browse("about:blank", ["--window-size=1280,800"]);
      const { ws, send, evaluate, until: ready } = page;
      ws.addEventListener("message", (event) => {
        const m = jsonObject(String(event.data));
        if (m.method === "Network.loadingFailed")
          failed.push(String(member(m, "params", "errorText")));
      });
      await send("Network.enable");
      const frames = (prefix: string) => asked.filter((p) => p.startsWith(prefix)).length;
      await send("Page.navigate", { url: `${server.url}home` });
      const fitted = `(() => { const f = document.querySelector(".hw-catalog-preview iframe"); return !!f.contentDocument?.querySelector("[data-hw-preview]") && f.style.transform.includes("scale"); })()`;
      await ready(`document.readyState === "complete" && ${fitted}`);
      await new Promise((r) => setTimeout(r, 1000));
      // Only the tiles in or near the view load: four rows of three at 1280 x 800, not all 40.
      near = frames("/story/");
      // No frame starts before the first paint.
      [paint, firstFrame] = (await evaluate(
        `[performance.getEntriesByName("first-paint")[0]?.startTime, Math.min(...performance.getEntriesByType("resource").filter((e) => e.initiatorType === "iframe").map((e) => e.startTime))]`,
      )) as [number, number];
      // The marked element alone shows, centred in its tile on what it paints, on the page's ground
      // around it, white, even where it has a ground of its own; the frame's canvas is cleared.
      const fit = (tile: number) =>
        evaluate(`(() => {
        const p = document.querySelectorAll(".hw-catalog-preview")[${tile}], f = p.firstElementChild, d = f.contentDocument;
        const r = d.querySelector(".box").getBoundingClientRect();
        const [tx, ty, s] = f.style.transform.match(/-?[\\d.]+/g).map(Number);
        return { dx: tx + (r.left + r.width / 2) * s - p.clientWidth / 2, dy: ty + (r.top + r.height / 2) * s - p.clientHeight / 2,
          spec: getComputedStyle(d.querySelector(".spec")).visibility, preview: getComputedStyle(d.querySelector("[data-hw-preview]")).visibility, ground: p.style.background, canvas: getComputedStyle(d.documentElement).backgroundColor };
      })()`) as Promise<Record<string, number | string>>;
      tiles = await Promise.all([fit(0), fit(1)]);
      await evaluate(`document.querySelector(".hw-catalog-grid li:last-child").scrollIntoView()`);
      await ready(
        `!!document.querySelector(".hw-catalog-grid li:last-child iframe").contentDocument?.querySelector("[data-hw-preview]")`,
      );
      scrolled = { asked: [...asked], failed: [...failed] };
      // `frameSrcdoc`: a page that refuses framing draws from its HTML; no frame load starts, so
      // none is cancelled.
      await send("Page.navigate", { url: `${server.url}inline` });
      await ready(`document.readyState === "complete" && ${fitted}`);
      await new Promise((r) => setTimeout(r, 1000));
      inline = {
        count: frames("/deny/"),
        hasSource: await evaluate(
          `[...document.querySelectorAll(".hw-catalog-preview iframe")].some((f) => f.hasAttribute("src"))`,
        ),
        failed: [...failed],
      };
      // Behind another tab the page is hidden and never paints: every tile loads at once.
      await send("Target.createTarget", { url: "about:blank" });
      hidden = await evaluate("document.hidden");
      const before = frames("/story/");
      await send("Page.navigate", { url: `${server.url}home` });
      await ready(`document.readyState === "complete"`);
      await until(() => frames("/story/") - before >= 40, "all frames in the hidden tab", {
        timeoutMs: 10_000,
        intervalMs: 100,
      });
      hiddenRequests = frames("/story/") - before;
    }, limit(60_000));
    afterAll(() => {
      page?.close();
      void server?.stop(true);
    });

    test("loads only nearby frames and starts none before the first paint", () => {
      expect(near).toBeGreaterThan(0);
      expect(near).toBeLessThan(20);
      expect(paint).toBeGreaterThan(0);
      expect(firstFrame).toBeGreaterThanOrEqual(paint);
    });

    test.each([
      ["wrapping its own ground", 0],
      ["painting its own ground", 1],
    ])("centers the preview %s and makes the canvas transparent", (_, tile) => {
      const at = tiles[tile];
      expect(Math.abs(at.dx as number)).toBeLessThan(1);
      expect(Math.abs(at.dy as number)).toBeLessThan(1);
      expect(at).toMatchObject({
        spec: "hidden",
        preview: "visible",
        ground: "rgb(255, 255, 255)",
        canvas: "rgba(0, 0, 0, 0)",
      });
    });

    test("loads the last tile when it scrolls into view", () => {
      expect(scrolled.asked).toContain("/story/39");
      expect(scrolled.failed).toEqual([]);
    });

    test("renders pages that deny framing by reading HTML for the nearby tiles", () => {
      expect(inline.count).toBeGreaterThan(0);
      expect(inline.count).toBeLessThan(20);
      expect(inline.hasSource).toBe(false);
      expect(inline.failed).toEqual([]);
    });

    test("loads every tile if a hidden document never paints", () => {
      expect(hidden).toBe(true);
      expect(hiddenRequests).toBe(40);
    });
  });

  // os at 1440 x 913 after v5.7.1: the lead at brand's measure pushed the first group's top below a
  // third of the window, so the rail marked nothing on load.
  test(
    "the rail marks the first group at the top of the page, however tall the lead",
    async () => {
      const { renderCatalog } = await import("../catalog/render.ts");
      const shellCss = brandFallbacks(
        readFileSync(join(import.meta.dirname, "..", "catalog", "catalog.css"), "utf8"),
        BRAND_TOKENS,
      );
      const html = `<!doctype html><html><head><style>${shellCss}</style></head><body>${renderCatalog(
        {
          title: "t",
          lead: "word ".repeat(200),
          provenance: "p",
          groups: ["A", "B", "C", "D", "E"].map((name) => ({
            name,
            items: Array.from({ length: 12 }, (_, i) => ({
              name: `${name}${i}`,
              href: `/${name}${i}`,
            })),
          })),
        },
      )}</body></html>`;
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: () => new Response(html, { headers: { "Content-Type": "text/html" } }),
      });
      const page = await browse("about:blank");
      try {
        const { send, evaluate, until } = page;
        await send("Emulation.setDeviceMetricsOverride", {
          width: 1440,
          height: 913,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await send("Page.navigate", { url: server.url.href });
        await until(`document.readyState === "complete"`);
        const scroller = `(() => { const m = document.querySelector("main"); return m && m.scrollHeight > m.clientHeight ? m : document.scrollingElement; })()`;
        const top = (g: string) => `document.getElementById("${g}").getBoundingClientRect().top`;
        const marked = `[...document.querySelectorAll(".hw-catalog-rail a[aria-current]")].map((a) => a.getAttribute("href")).join()`;
        expect(await evaluate(`${top("a")} > innerHeight / 3`)).toBe(true);
        await until(`${marked} === "#a"`);
        // Scrolled within the lead, no group has passed the third: the first stays marked.
        await evaluate(`${scroller}.scrollTop = 5`);
        await new Promise((r) => setTimeout(r, 300));
        expect(await evaluate(`${top("a")} > innerHeight / 3 && ${marked} === "#a"`)).toBe(true);
        // Scrolled, a group counts once its top passes a third of the window.
        await evaluate(`${scroller}.scrollTop += ${top("b")} - innerHeight / 3 + 2`);
        await until(`${marked} === "#b"`);
        await evaluate(`${scroller}.scrollTop = 0`);
        await until(`${marked} === "#a"`);
      } finally {
        page.close();
        void server.stop(true);
      }
    },
    limit(60_000),
  );

  // After v5.7.1's measure, consumers saw "… v2.3.1 · 4 / components · 17 states" and a second
  // line opening on a bare "·".
  describe("the provenance line", () => {
    const widths = Array.from({ length: (900 - 280) / 10 + 1 }, (_, i) => i * 10 + 280);
    const screens = new Map<number, { lines: string[]; fits: unknown }>();
    const parts = [
      "certificate-verifier src/stories",
      "@hackersandwizards/brand v2.3.1",
      "4 components",
      "17 states",
    ];
    beforeAll(async () => {
      const { renderCatalog } = await import("../catalog/render.ts");
      const shellCss = brandFallbacks(
        readFileSync(join(import.meta.dirname, "..", "catalog", "catalog.css"), "utf8"),
        BRAND_TOKENS,
      );
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>${shellCss}</style></head><body>${renderCatalog(
        { title: "t", lead: "l", provenance: parts.join(" · "), groups: [] },
      )}</body></html>`;
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: () => new Response(html, { headers: { "Content-Type": "text/html" } }),
      });
      const page = await browse("about:blank");
      const provenance = `document.querySelector(".hw-catalog-provenance")`;
      // The line's text grouped by the top of each character's box, a pixel apart counting as one.
      const rows = `(() => {
      const p = ${provenance};
      const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      const rows = new Map();
      for (let node; (node = walk.nextNode()); )
        for (let i = 0; i < node.length; i++) {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const rect = range.getClientRects()[0];
          if (!rect) continue;
          const top = [...rows.keys()].find((t) => Math.abs(t - rect.top) < 1) ?? rect.top;
          rows.set(top, (rows.get(top) ?? "") + node.data[i]);
        }
      return [...rows].sort(([a], [b]) => a - b).map(([, text]) => text.trim());
    })()`;
      try {
        const { send, evaluate, until } = page;
        await send("Page.navigate", { url: server.url.href });
        await until(`document.readyState === "complete"`);
        for (const width of widths) {
          await send("Emulation.setDeviceMetricsOverride", {
            width,
            height: 800,
            deviceScaleFactor: 1,
            mobile: false,
          });
          screens.set(width, {
            lines: (await evaluate(rows)) as string[],
            fits: await evaluate(`(${provenance}).scrollWidth <= (${provenance}).clientWidth`),
          });
        }
      } finally {
        page.close();
        void server.stop(true);
      }
    }, limit(60_000));

    test.each(widths)("wraps parts without splitting one or overflowing at %ipx", (width) => {
      const screen = screens.get(width);
      assert(screen, `the provenance measurement at ${width}px`);
      expect(screen.lines).not.toContainEqual(matchingText(/^·/));
      const rendered = screen.lines.join("\n");
      const escaped = parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      expect(rendered.match(new RegExp(escaped.join("|"), "g"))).toEqual(parts);
      expect(screen.fits).toBe(true);
    });

    test("the viewport range exercises more than five wrapped layouts", () => {
      expect([...screens.values()].filter(({ lines }) => lines.length > 1).length).toBeGreaterThan(
        5,
      );
    });
  });

  describe("a marked catalog tile", () => {
    let tiles: Record<string, string | number>[];
    beforeAll(async () => {
      const { renderCatalog } = await import("../catalog/render.ts");
      const shellCss = brandFallbacks(
        readFileSync(join(import.meta.dirname, "..", "catalog", "catalog.css"), "utf8"),
        BRAND_TOKENS,
      );
      const part =
        '<span class="part" style="display:inline-block;width:200px;height:100px;background:rgb(1, 2, 3)">x</span><span class="other">y</span>';
      const wide = 'style="width:5000px;height:100px;background:rgb(1, 2, 3)"';
      const clipping = 'style="overflow:hidden;width:300px"';
      const stories: { html: string; size?: [number, number] }[] = [
        { html: `<div data-hw-preview>${part}</div>`, size: [1440, 900] },
        { html: `<div data-hw-preview=".part">${part}</div>`, size: [1440, 900] },
        { html: `<div data-hw-preview=".part">${part}</div>` },
        { html: `<div data-hw-preview ${clipping}><div><div ${wide}></div></div></div>` },
        { html: `<div data-hw-preview=".part" ${clipping}><div class="part" ${wide}></div></div>` },
        { html: `<div data-hw-preview="1">${part}</div>` },
        { html: `<div data-hw-preview=".none">${part}</div>` },
      ];
      const home = `<!doctype html><html><head><style>${shellCss}</style></head><body>${renderCatalog(
        {
          title: "t",
          lead: "l",
          provenance: "p",
          groups: [
            {
              name: "Parts",
              items: stories.map(({ size }, i) => ({
                name: `x${i}`,
                href: `/x${i}`,
                frame: `/story/${i}`,
                frameSize: size,
              })),
            },
          ],
        },
      )}</body></html>`;
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(req) {
          const { pathname } = new URL(req.url);
          const body =
            pathname === "/home"
              ? home
              : `<!doctype html><html style="background:rgb(9, 9, 9)"><body><main><p class="spec">Spec text</p>${stories[Number(pathname.split("/").pop())]?.html}</main></body></html>`;
          return new Response(body, { headers: { "Content-Type": "text/html" } });
        },
      });
      const page = await browse(`${server.url}home`, ["--window-size=1280,1400"]);
      try {
        const { evaluate, until } = page;
        await until(
          `document.readyState === "complete" && document.querySelectorAll(".hw-catalog-preview iframe").length === ${stories.length} && [...document.querySelectorAll(".hw-catalog-preview iframe")].every((f) => f.contentDocument?.getElementById("hw-preview-only"))`,
        );
        const tile = (i: number) =>
          evaluate(`(() => {
        const p = document.querySelectorAll(".hw-catalog-preview")[${i}], f = p.firstElementChild, d = f.contentDocument;
        const shown = (s) => { const e = d.querySelector(s); return e && getComputedStyle(e).visibility; };
        return { w: f.style.width, h: f.style.height, t: f.style.transform, ground: p.style.background, canvas: getComputedStyle(d.documentElement).backgroundColor,
          spec: shown(".spec"), part: shown(".part"), other: shown(".other"), pw: p.clientWidth, ph: p.clientHeight };
      })()`) as Promise<Record<string, string | number>>;
        tiles = await Promise.all(stories.map((_, i) => tile(i)));
      } finally {
        page.close();
        void server.stop(true);
      }
    }, limit(60_000));

    test("a sized tile keeps its window and shows the mark against its ground", () => {
      expect(tiles[0]).toMatchObject({
        w: "1440px",
        h: "900px",
        t: matchingText(/^scale\([\d.]+\)$/),
        spec: "hidden",
        part: "visible",
        other: "visible",
        ground: "rgb(9, 9, 9)",
        canvas: "rgba(0, 0, 0, 0)",
      });
    });

    test.each([
      ["a valid selector in a sized tile", 1, "hidden"],
      ["a valid selector in a fitted tile", 2, "hidden"],
      ["a numeric value", 5, "visible"],
      ["a selector with no match", 6, "visible"],
    ])("%s shows only its marked content", (_, index, unselected) => {
      expect(tiles[index]).toMatchObject({ spec: "hidden", part: "visible", other: unselected });
    });

    test.each([
      ["around the mark", 3],
      ["around its selected part", 4],
    ])("uses the visible 300 px clipping box %s instead of the 5000 px box", (_, index) => {
      const { t, ph, pw } = tiles[index];
      const scale = /scale\(([\d.]+)\)/.exec(String(t));
      assert(scale, "the fitted preview's scale");
      expect(Number(scale[1])).toBeCloseTo(
        Math.min(0.75, ((ph as number) - 16) / 100, ((pw as number) - 16) / 300),
        2,
      );
    });
  });

  test("a group of markup draws it in place of tiles, without a count", async () => {
    const { renderCatalog } = await import("../catalog/render.ts");
    const html = renderCatalog({
      title: "t",
      lead: "l",
      provenance: "p",
      groups: [
        { name: "Parts", items: [{ name: "x", href: "/x" }] },
        { name: "Foundations", items: [], html: "<p>Tokens</p>" },
      ],
    });
    expect(html).toContain(
      '<li><a href="#foundations"><span>Foundations</span></a></li></ul></nav>',
    );
    expect(html).toContain(
      '</section><section class="hw-catalog-group" id="foundations"><h2>Foundations</h2><div class="hw-catalog-text"><p>Tokens</p></div></section></div>',
    );
  });

  test("a group of whitespace draws nothing; two groups under one anchor fail", async () => {
    const { renderCatalog } = await import("../catalog/render.ts");
    const base = { title: "t", lead: "l", provenance: "p" };
    const item = { name: "x", href: "/x" };
    const html = renderCatalog({
      ...base,
      groups: [
        { name: "Parts", items: [item] },
        { name: "Foundations", items: [], html: "\n  " },
      ],
    });
    expect(html).not.toContain("foundations");
    expect(() =>
      renderCatalog({
        ...base,
        groups: [
          { name: "Form Fields", items: [item] },
          { name: "form-fields", items: [item] },
        ],
      }),
    ).toThrow('catalog: the groups "Form Fields" and "form-fields" both draw as #form-fields');
  });

  test("the search finds a tile by its `search` words, which the tile does not show", async () => {
    const { renderCatalog } = await import("../catalog/render.ts");
    const html = renderCatalog({
      title: "t",
      lead: "l",
      provenance: "p",
      groups: [{ name: "Parts", items: [{ name: "Grid slide", href: "/x", search: "GridSlide" }] }],
    });
    expect(html).toContain('data-search="parts grid slide  gridslide"');
    expect(html).not.toContain(">GridSlide<");
  });

  test("group anchors keep non-ASCII letters", async () => {
    const { renderCatalog } = await import("../catalog/render.ts");
    const item = { name: "x", href: "/x" };
    const html = renderCatalog({
      title: "t",
      lead: "l",
      provenance: "p",
      groups: [
        { name: "Übersicht", items: [item] },
        { name: "bersicht", items: [item] },
        { name: "A\u0308nderung", items: [item] },
      ],
    });
    expect(html).toContain('id="änderung"');
    expect(html).toContain('id="übersicht"');
    expect(html).toContain('id="bersicht"');
  });
});

describe("shared prettier config", () => {
  test("an .astro file is formatted, its plugin found from the package, not the repository", () => {
    const config = join(import.meta.dirname, "..", "config", "prettier.js");
    const dir = temp();
    write(dir, {
      "package.json": JSON.stringify({ prettier: config }),
      "A.astro": '---\nconst a=1\n---\n<div   class="x">{a}</div>\n',
    });
    const prettier = join(import.meta.dirname, "..", "node_modules", ".bin", "prettier");
    const r = spawnSync(prettier, ["--check", "--ignore-unknown", "A.astro"], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(`${r.stdout}${r.stderr}`).toContain("[warn] A.astro");
    expect(r.status).toBe(1);
  });
});

describe("shared stylelint config", () => {
  describe("Tailwind directives and Astro style attributes", () => {
    let dir: string;
    const config = join(import.meta.dirname, "..", "config", "stylelint.js");
    const packages = join(import.meta.dirname, "..", "node_modules");
    const lateImport = 'a { color: red; }\n@import "./component.css";\n';
    const cardPad = `@utility card-pad-* {
  --hw-card-pad: --spacing(--value(integer));
  --hw-card-pad: --spacing(--value(integer)) --spacing(--modifier(integer));
}
`;
    const duplicate = "a { --a: 1; --a: 2; }\n";
    const tailwind = '@import "tailwindcss";\n';
    const duplicateRule = "declaration-block-no-duplicate-custom-properties";
    const valueRule = "declaration-property-value-no-unknown";
    const lint = (file: string) =>
      spawnSync(
        join(dir, "node_modules/stylelint/bin/stylelint.mjs"),
        ["--formatter", "compact", file],
        { cwd: dir, encoding: "utf8" },
      );

    beforeAll(() => {
      dir = repo(
        {
          "package.json": '{"type":"module"}\n',
          "stylelint.config.js": `import styles from "${config}";\nexport default styles();\n`,
          "apply.css": "a { @apply border-border; }\n",
          "invalid-media.css": "@media (width >) { a { color: red; } }\n",
          "inline.astro": '<div style="display: grid; gap: 0.5rem"></div>\n',
          "bare.css": "color: red;\n",
          "inline-color.astro": '<div style="color: red"></div>\n',
          "bare.astro": "<style>color: red;</style>\n",
          "bare-media.astro": "<style>@media (width > 40rem) { color: red; }</style>\n",
          "tailwind.css": `@import "tailwindcss";\n${lateImport}`,
          "tailwind.astro": `<style>\n@import 'tailwindcss' layer(utilities) source(none);\n${lateImport}</style>\n`,
          "late-import.css": lateImport,
          "tailwind-subpath.css": `@import "tailwindcss/theme.css";\n${lateImport}`,
          "mixed.astro": `<style>\n@import "tailwindcss";\n</style>\n<style>\n${lateImport}</style>\n`,
          "injected.astro": "<style is:inline set:html={answerCss}></style>\n",
          "injected-whitespace.astro":
            '<style set:html={answerCss} data-label=">">\n  \n</style>\n',
          "empty.astro": "<style></style>\n",
          "empty.css": "",
          "attribute-text.astro": '<style data-label=" set:html "></style>\n',
          "unquoted-attribute.astro": "<style data-label= set:html ></style>\n",
          "tailwind-utility.css": `${tailwind}${cardPad}`,
          "tailwind-utility.astro": `<style>\n${tailwind}${cardPad}</style>\n`,
          "tailwind-duplicate.css": `${tailwind}${duplicate}`,
          "utility.css": cardPad,
          "utility-sibling.astro": `<style>\n${tailwind}</style>\n<style>\n${cardPad}</style>\n`,
          "utility-nested.css": `${tailwind}@utility nested {\n${duplicate}}\n`,
          "foreign-value.css":
            ".a { --hw-table-held: none; } .b { position: var(--hw-table-held, sticky); }\n",
          "unknown-fallback.css": ".a { position: var(--missing, nonsense); }\n",
          "invalid-position.css": ".c { position: nonsense; }\n",
          "local-value.css": ".a { --held: none; position: var(--held, sticky); }\n",
          "mixed-values.css":
            ".a { --held: sticky; } .b { --held: none; position: var(--held); }\n",
          "typed-value.css":
            '@property --held { syntax: "<color>"; inherits: true; initial-value: red; }\n.a { position: var(--held); }\n',
        },
        true,
        temp(cache),
      );
      // Isolated installs can give Stylelint and postcss-html different PostCSS instances.
      const stylelint = join(dir, "node_modules/stylelint");
      cpSync(join(packages, "stylelint"), stylelint, { recursive: true });
      cpSync(join(packages, "postcss"), join(stylelint, "node_modules/postcss"), {
        recursive: true,
      });
    });

    test.each([
      "apply.css",
      "inline.astro",
      "inline-color.astro",
      "tailwind.css",
      "tailwind.astro",
      "injected.astro",
      "injected-whitespace.astro",
      "tailwind-utility.css",
      "tailwind-utility.astro",
      "foreign-value.css",
      "unknown-fallback.css",
    ])("accepts %s", (file) => {
      const result = lint(file);
      expect(result.status, result.stdout + result.stderr).toBe(0);
    });

    test.each([
      ["invalid-media.css", "media-query-no-invalid"],
      ["bare.css", "no-invalid-position-declaration"],
      ["bare.astro", "no-invalid-position-declaration"],
      ["bare-media.astro", "no-invalid-position-declaration"],
      ["late-import.css", "no-invalid-position-at-import-rule"],
      ["tailwind-subpath.css", "no-invalid-position-at-import-rule"],
      ["mixed.astro", "no-invalid-position-at-import-rule"],
      ["empty.astro", "no-empty-source"],
      ["empty.css", "no-empty-source"],
      ["attribute-text.astro", "no-empty-source"],
      ["unquoted-attribute.astro", "no-empty-source"],
      ["tailwind-duplicate.css", duplicateRule],
      ["utility.css", duplicateRule],
      ["utility-sibling.astro", duplicateRule],
      ["utility-nested.css", duplicateRule],
      ["invalid-position.css", valueRule],
      ["local-value.css", valueRule],
      ["mixed-values.css", valueRule],
      ["typed-value.css", valueRule],
    ])("rejects %s with %s", (file, rule) => {
      const result = lint(file);
      const output = result.stdout + result.stderr;
      expect(result.status, output).toBe(2);
      expect(output).toContain(`(${rule})`);
    });
  });

  describe("custom-property definitions", () => {
    let dir: string;
    const config = join(import.meta.dirname, "..", "config", "stylelint.js");
    const stylelint = join(import.meta.dirname, "..", "node_modules", ".bin", "stylelint");
    const lint = (pattern: string) =>
      spawnSync(stylelint, [pattern], { cwd: dir, encoding: "utf8" });

    beforeAll(() => {
      dir = repo({
        "package.json": JSON.stringify({
          name: "fx",
          type: "module",
          dependencies: { "@hackersandwizards/brand": "1.0.0" },
        }),
        "node_modules/@hackersandwizards/brand/package.json": JSON.stringify({
          exports: { "./tokens.root.css": "./generated/tokens.root.css" },
        }),
        "node_modules/@hackersandwizards/brand/generated/tokens.root.css":
          ":root { --color-ink: #000; }\n",
        "src/own.css": ":root { --own-gap: 1rem; }\n",
        "stylelint.config.js": `import styles from "${config}";\nexport default styles({ importFrom: ["./src/own.css"] });\n`,
        "src/ok.css": "a { color: var(--color-ink); margin: var(--own-gap); }\n",
        "src/bad.css": "a { color: var(--color-nope); }\n",
        "src/A.astro":
          '<style set:html={items.map((i) => i.css).join("")} />\n<style\n  set:html={x}\n/>\n<p>a</p>\n<style>\n  a { color: var(--color-nope); }\n</style>\n',
        "src/B.astro": "<style set:html={a.map((i) => i.css)} />\n<p>a</p>\n",
      });
    });

    test("a custom property brand and the repository do not define goes red", () => {
      const r = lint("src/*.css");
      expect(r.status).toBe(2);
      const out = `${r.stdout}${r.stderr}`;
      expect(out).toContain("src/bad.css");
      expect(out).toContain("--color-nope");
      expect(out).not.toContain("src/ok.css");
    });

    test("self-closing styles preserve the line of the following CSS finding", () => {
      const astro = lint("src/A.astro");
      expect(`${astro.stdout}${astro.stderr}`).toMatch(/src\/A\.astro\s+7:\d+/);
      expect(`${astro.stdout}${astro.stderr}`).not.toContain("Unknown word");
    });

    test("a self-closing Astro style has no CSS to lint", () => {
      expect(lint("src/B.astro").status).toBe(0);
    });

    test("the preset fails when the declared brand package is missing", () => {
      const brand = join(dir, "node_modules/@hackersandwizards/brand");
      const absent = `${brand}-absent`;
      renameSync(brand, absent);
      try {
        expect(lint("src/ok.css").status).not.toBe(0);
      } finally {
        renameSync(absent, brand);
      }
    });
  });

  test("the brand package reads its own exported token definitions", () => {
    const config = join(import.meta.dirname, "..", "config", "stylelint.js");
    const dir = repo({
      "package.json": JSON.stringify({
        name: "@hackersandwizards/brand",
        type: "module",
        exports: { "./tokens.root.css": "./generated/tokens.root.css" },
      }),
      "generated/tokens.root.css": ":root { --color-ink: #000; }\n",
      "stylelint.config.js": `import styles from "${config}";\nexport default styles();\n`,
      "src/ok.css": "a { color: var(--color-ink); }\n",
      "src/bad.css": "a { color: var(--color-nope); }\n",
    });
    const stylelint = join(import.meta.dirname, "..", "node_modules", ".bin", "stylelint");
    const result = spawnSync(stylelint, ["--formatter", "compact", "src/*.css"], {
      cwd: dir,
      encoding: "utf8",
    });
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(2);
    expect(output).toContain(
      'src/bad.css: line 1, col 16, error - Unexpected custom property "--color-nope" inside declaration "color". (csstools/value-no-unknown-custom-properties)',
    );
    expect(output).not.toContain("src/ok.css");
  });

  test("composes passes in a CSS Module and stays unknown elsewhere", () => {
    const config = join(import.meta.dirname, "..", "config", "stylelint.js");
    const dir = repo({
      "package.json": JSON.stringify({ name: "fx", type: "module" }),
      "stylelint.config.js": `import styles from "${config}";\nexport default styles();\n`,
      "src/card.module.css": ".card { composes: base from './base.module.css'; colr: red; }\n",
      "src/plain.css": ".card { composes: base; }\n",
    });
    const stylelint = join(import.meta.dirname, "..", "node_modules", ".bin", "stylelint");
    const result = spawnSync(stylelint, ["--formatter", "compact", "src/*.css"], {
      cwd: dir,
      encoding: "utf8",
    });
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(2);
    expect(output).toContain(
      'src/plain.css: line 1, col 9, error - Unknown property "composes" (property-no-unknown)',
    );
    expect(output).toContain(
      'src/card.module.css: line 1, col 50, error - Unknown property "colr" (property-no-unknown)',
    );
    expect(output).not.toContain("card.module.css: line 1, col 9");
  });

  test("a submodule's files are not linted", () => {
    const config = join(import.meta.dirname, "..", "config", "stylelint.js");
    const dir = repo({
      "package.json": JSON.stringify({
        name: "fx",
        type: "module",
        dependencies: { "@hackersandwizards/brand": "1.0.0" },
      }),
      "node_modules/@hackersandwizards/brand/package.json": JSON.stringify({
        exports: { "./tokens.root.css": "./tokens.root.css" },
      }),
      "node_modules/@hackersandwizards/brand/tokens.root.css": ":root { --color-ink: #000; }\n",
      "stylelint.config.js": `import styles from "${config}";\nexport default styles();\n`,
      ".gitmodules": '[submodule "sub"]\n\tpath = sub\n\turl = ../sub.git\n',
      "sub/a.css": "a { color: var(--color-nope); }\n",
      "b.css": "a { color: var(--color-nope); }\n",
    });
    const stylelint = join(import.meta.dirname, "..", "node_modules", ".bin", "stylelint");
    const r = spawnSync(stylelint, ["**/*.css"], { cwd: dir, encoding: "utf8" });
    const out = `${r.stdout}${r.stderr}`;
    expect(out).toContain("b.css");
    expect(out).not.toContain("sub/a.css");
  });
});
