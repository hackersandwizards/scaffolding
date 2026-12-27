# Tests and restructuring

Put the points that apply into a delegate's first brief, the reviewer's included.

## Adding or reshaping tests

- One generator or row set per outcome, each pairing its input with its literal result: an expected
  value from a condition, a helper or a `.map` that branches copies the production rule.
- One check per `expect`: no array of two states, no regex joining two negatives, no `toEqual`
  replacing `toBe` on a DOM node.
- A long test split by behaviour keeps the state each old assertion ran on: the combined fixture is
  built once and the rows read it.
- An order row has an input whose order differs from the expected one; a placement check is a literal
  list, never two `indexOf` compared, since -1 passes.
- An assertion moves with its case; it is removed only as a duplicate of one in the same test, named by file and line. A new
  row asserts what no existing test does.
- Browser tests sharing one browser get a context each.
- For a count or no-condition rule, hand implementer and reviewer a detector for the shapes the rule
  cannot see: several calls packed into one object, checks folded into `filter`, a loop over fixed
  cases, `expect` in hooks and helpers.

## Restructuring for a design rule

- An extracted function takes its cases along as direct rows where that is the cheapest level that
  shows them, an extracted module its own test file; a draw or layout function's test compares every coordinate and colour with literals.
- A comment stating a fact (a measurement, a past failure, a reason) moves with its code.
- No stand-ins: filter plus sort for a flagged loop, a condition moved into a `??` default or helper,
  loose parameters packed into an object, a boolean or state object handed between steps.
- No behaviour change the rule does not force: a crash on empty input stays, gets a pinning test and
  is reported. Order is behaviour too (serialised keys, reads, which error surfaces first, when a
  request joins a shared promise): pin each literally.
- An empty allowlist is asserted as zero over every scanned entry, never as a table of zero rows.
- The reviewer lists every stored reference to a moved symbol or path, instruction files and check
  configs included; a check naming the moved file is shown red by a control.
- Rows on the same file run one after the other.
- Name each `import.meta.glob` folder: a file extracted into it becomes a chunk of its own.
