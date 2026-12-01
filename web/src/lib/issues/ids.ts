// Issue ids in the list: the project prefix is the same on nearly every row, so rows drop it
// ("beads-a4k.3" shows as "a4k.3"). The full id stays in the detail view and in the copy button.

/**
 * The prefix of a bd id: what comes before the last "-" of the part before the first ".".
 * "beads-a4k.3" -> "beads", "my-proj-x1" -> "my-proj", "a" -> "" (no prefix).
 */
export function idPrefix(id: string): string {
  const dot = id.indexOf(".");
  const base = dot < 0 ? id : id.slice(0, dot);
  const dash = base.lastIndexOf("-");
  return dash > 0 ? base.slice(0, dash) : "";
}

/**
 * The local project prefix of a list: the most frequent one among its ids (ties: the one seen first),
 * "" when no id has one. A list can hold ids of other projects (multi-repo); those are the minority.
 */
export function localPrefix(ids: Iterable<string>): string {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const p = idPrefix(id);
    if (p !== "") counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  let best = "";
  let bestN = 0;
  for (const [p, n] of counts) {
    if (n > bestN) {
      best = p;
      bestN = n;
    }
  }
  return best;
}

/** The id without the local prefix ("beads-a4k.3" -> "a4k.3"); an id of another prefix is returned whole. */
export function shortId(id: string, prefix: string): string {
  if (prefix === "") return id;
  const head = `${prefix}-`;
  return id.startsWith(head) && id.length > head.length ? id.slice(head.length) : id;
}
