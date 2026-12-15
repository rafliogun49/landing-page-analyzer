import { describe, expect, it } from "vitest";
import readme from "../../../README.md?raw";
import { ANALYSIS_SYSTEM_PROMPT } from "../src/analysis-prompt";
import { VISUAL_READ_SYSTEM_PROMPT } from "../src/visual-read-prompt";

describe("README", () => {
  it("quotes both system prompts word for word", () => {
    expect(readme).toContain(VISUAL_READ_SYSTEM_PROMPT);
    expect(readme).toContain(ANALYSIS_SYSTEM_PROMPT);
  });
});
