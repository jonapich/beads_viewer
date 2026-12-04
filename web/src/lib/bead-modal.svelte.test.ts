import { beforeEach, describe, expect, it } from "vitest";
import { backBead, beadModal, closeBead, openBead, topBead } from "./bead-modal.svelte";

describe("the bead modal", () => {
  beforeEach(() => closeBead());

  it("is closed to begin with", () => {
    expect(topBead()).toBeUndefined();
    expect(beadModal.stack).toEqual([]);
  });

  it("opens on an id and swaps to another, keeping the way back", () => {
    openBead("beads-a");
    expect(topBead()).toBe("beads-a");
    openBead("beads-b");
    expect(topBead()).toBe("beads-b");
    expect(beadModal.stack).toEqual(["beads-a", "beads-b"]);
  });

  it("does nothing for the id already shown", () => {
    openBead("beads-a");
    openBead("beads-a");
    expect(beadModal.stack).toEqual(["beads-a"]);
  });

  it("goes back one id at a time, and closes when the last one is popped", () => {
    openBead("beads-a");
    openBead("beads-b");
    backBead();
    expect(topBead()).toBe("beads-a");
    backBead();
    expect(topBead()).toBeUndefined();
    backBead(); // already closed: harmless
    expect(beadModal.stack).toEqual([]);
  });

  it("closes from any depth", () => {
    openBead("beads-a");
    openBead("beads-b");
    openBead("beads-c");
    closeBead();
    expect(topBead()).toBeUndefined();
    openBead("beads-d");
    expect(beadModal.stack).toEqual(["beads-d"]);
  });
});
