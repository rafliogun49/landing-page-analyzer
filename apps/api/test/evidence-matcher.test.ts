import { describe, expect, it } from "vitest";
import { renderedPageSchema, type Issue } from "@lpa/shared";
import { checkEvidence } from "../src/evidence";
import healthy from "./fixtures/healthy-notion.json";

const page = renderedPageSchema.parse(healthy);
const issue = (evidence: string): Issue => ({
  severity: "high",
  section: "Hero",
  evidence,
  visual: true,
  title: "t",
  why: "w",
  fix: "f",
});

describe("Evidence Matcher with non-text-block quotes", () => {
  it("accepts a quote that is only a button label, with no pin", () => {
    expect(page.textBlocks.some((b) => b.text.includes("Close sidebar"))).toBe(false);
    const { checked, failedQuotes } = checkEvidence(page, [issue("Close sidebar")]);
    expect(failedQuotes).toEqual([]);
    expect(checked).toHaveLength(1);
    expect(checked[0].pin).toBeUndefined();
  });

  it("accepts a quote that is only image alt text", () => {
    const { checked } = checkEvidence(page, [issue("Nvidia")]);
    expect(checked).toHaveLength(1);
  });

  it("still pins a quote found in a text block, and still rejects invented quotes", () => {
    const { checked, failedQuotes } = checkEvidence(page, [issue("Get Notion free"), issue("Totally invented words")]);
    expect(checked[0].pin).toBeDefined();
    expect(failedQuotes).toEqual(["Totally invented words"]);
  });
});
