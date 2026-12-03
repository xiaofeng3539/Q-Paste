import { describe, expect, test } from "vitest";
import { computePreviewImageBox } from "./imagePreviewUtils";

describe("computePreviewImageBox", () => {
  test("fits landscape image tightly within 90vw x 90vh", () => {
    expect(computePreviewImageBox(1600, 900, 1200, 800)).toEqual({
      width: 1080,
      height: 608,
    });
  });

  test("fits tall portrait image tightly to height without wide empty horizontal box", () => {
    expect(computePreviewImageBox(32, 120, 1180, 760)).toEqual({
      width: 182,
      height: 684,
    });
  });

  test("fits small image up proportionally just like max-w-[90vw] max-h-[90vh]", () => {
    expect(computePreviewImageBox(64, 40, 1180, 760)).toEqual({
      width: 1062,
      height: 664,
    });
  });

  test("fits square image symmetrically", () => {
    expect(computePreviewImageBox(500, 500, 1000, 600)).toEqual({
      width: 540,
      height: 540,
    });
  });

  test("returns null for non-positive or non-finite dimensions", () => {
    expect(computePreviewImageBox(0, 100, 1000, 800)).toBeNull();
    expect(computePreviewImageBox(100, -5, 1000, 800)).toBeNull();
    expect(computePreviewImageBox(100, 100, 0, 800)).toBeNull();
    expect(computePreviewImageBox(Number.NaN, 100, 1000, 800)).toBeNull();
  });
});
