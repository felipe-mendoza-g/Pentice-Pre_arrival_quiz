import { describe, expect, it } from "vitest";
import { splitSections } from "../src/sources/sections.ts";
import { harborLofts, pineCourt } from "./helpers/house-rules.ts";

function titlesOf(markdown: string): string[] {
  return splitSections(markdown).map((section) => section.title);
}

describe("splitSections", () => {
  it("finds the sections of Harbor Lofts in file order", () => {
    expect(titlesOf(harborLofts)).toEqual([
      "Check-in and check-out",
      "Guests and visitors",
      "Noise",
      "Parking",
      "Smoking and pets",
      "Deposits and damages",
      "Trash and recycling",
      "Amenities",
      "Emergencies",
    ]);
  });

  it("finds the sections of Pine Court in file order", () => {
    expect(titlesOf(pineCourt)).toEqual([
      "Arrival",
      "Who can stay",
      "Quiet",
      "Pool",
      "Cars",
      "Pets",
      "Smoking",
      "Money",
      "Kitchen and laundry",
      "Waste",
      "Help",
    ]);
  });

  it("gives each section its own text and leaves out the text before the first heading", () => {
    const markdown = "# Title\n\nWelcome.\n\n## Noise\n\nBe quiet.\n\n## Pool\n\nNo glass.\n";

    const sections = splitSections(markdown).map(({ title, text }) => ({ title, text: text.trim() }));

    expect(sections).toEqual([
      { title: "Noise", text: "Be quiet." },
      { title: "Pool", text: "No glass." },
    ]);
  });

  it("keeps a ### heading inside its section", () => {
    const sections = splitSections("## Pool\n\nNo glass.\n\n### Towels\n\nIn the unit.\n");

    expect(sections).toHaveLength(1);
    expect(sections[0]?.title).toBe("Pool");
    expect(sections[0]?.text).toContain("In the unit.");
  });

  it.each(["", "# Title\n\nOnly an introduction.\n"])("returns no sections for %j", (markdown) => {
    expect(splitSections(markdown)).toEqual([]);
  });
});
