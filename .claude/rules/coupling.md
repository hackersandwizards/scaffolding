---
paths:
  - "**/package.json"
  - "**/{bun.lock,bun.lockb,package-lock.json,pnpm-lock.yaml,yarn.lock}"
  - "**/{pyproject.toml,uv.lock,requirements*.txt,Cargo.toml,go.mod}"
  - "**/node_modules/@hackersandwizards/**"
  - ".gitmodules"
  - ".github/**"
---

# Coupling

Keep repositories as loosely coupled as the job allows: each builds, tests and runs from its own
checkout and the packages it pins.

- Take what another repository owns from what it publishes: a package installed from a version tag,
  used only through its `bin` commands, run as `bun run <name>`, and the files its `exports` names,
  or a URL its owner publishes.
- A package other repositories use declares that surface in `bin` and `exports`. Renaming a
  command, changing its arguments or moving an exported file is a release whose commit names the
  change. A release that needs a newer version of another of our packages, or needs it installed
  for a command it ships, names that minimum in its commit, the line a consumer reads at the raise.
- Pins follow each release at once: whoever releases a package runs scaffolding's `raise-all` right
  after the tag, which raises every consumer checkout on the machine in one pass, and an agent opens
  only a consumer it reports red. A change of devDependencies alone ships nothing and is no release.
- The hub's rule and skill sync is the one sync between repositories, run once per batch of hub
  commits.
- Take a fact another repository owns, such as a brand value, a price or a product fact, from its
  package, never retyped or copied. The one copy allowed is a file the repository serves while it
  cannot install the package, recorded beside the copy with its origin and version.
- Read a dependency's licence before adding it, and decide whether this project may take it under
  that licence: what the licence demands (copyleft such as GPL or AGPL, attribution, non-commercial
  or source-available terms) against how the project is used and passed on (internal tool, client
  delivery, public repository, sold product). Add one whose terms the project cannot meet only
  with the person's decision. Where the project has its own licence check or policy, it decides.
- A check of consumers ships as a command each consumer runs in its own gate, never as a script in
  the owner that reads their checkouts.
- Where two repositories only look alike, each keeps its own code rather than sharing a package.
