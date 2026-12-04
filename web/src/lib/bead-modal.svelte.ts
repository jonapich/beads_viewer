// The bead modal (beads-d3j): the issue detail opened over the page when a bead id is clicked. One
// modal whose content is swapped; the ids it came from stay on a small stack so "Back" can return.
// No history entry and the URL does not change: any route change closes it (BeadModal.svelte).

export const beadModal = $state({ stack: [] as string[] });

/** The id shown; undefined while the modal is closed. */
export function topBead(): string | undefined {
  return beadModal.stack[beadModal.stack.length - 1];
}

/** Opens the modal on `id`, or swaps its content to it. The same id again changes nothing. */
export function openBead(id: string): void {
  if (topBead() === id) return;
  beadModal.stack.push(id);
}

/** Back to the id before this one. */
export function backBead(): void {
  beadModal.stack.pop();
}

/** Closes the modal. */
export function closeBead(): void {
  beadModal.stack.length = 0;
}
