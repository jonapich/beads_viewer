/**
 * How many label chips fit in a row's label column.
 *
 * `widths` are the measured chip widths in px, in display order. `available` is the column's width,
 * `gap` the space between two chips, `moreWidth` the width of the "+N" chip that stands in for the
 * rest. Every label is shown when they all fit; otherwise as many as leave room for "+N" after
 * them (so "+N" only ever stands for labels that really did not fit). Returns a count in
 * [0, widths.length]: 0 means only "+N" is shown.
 */
export function fitLabels(widths: readonly number[], available: number, gap: number, moreWidth: number): number {
  const n = widths.length;
  if (n === 0) return 0;
  let used = 0;
  for (let i = 0; i < n; i++) used += widths[i]! + (i > 0 ? gap : 0);
  if (used <= available) return n;

  // The first k chips plus "+N" (the "+N" chip follows the last of them, with one gap).
  let k = 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const next = sum + widths[i]! + (i > 0 ? gap : 0);
    if (next + gap + moreWidth > available) break;
    sum = next;
    k = i + 1;
  }
  return k;
}
