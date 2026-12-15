import { describe, expect, it } from "vitest";
import raw from "../../../README.md?raw";
import { ANALYSIS_SYSTEM_PROMPT } from "../src/analysis-prompt";
import { VISUAL_READ_SYSTEM_PROMPT } from "../src/visual-read-prompt";

const readme = raw.replace(/\r\n/g, "\n");

describe("README", () => {
  it("quotes both system prompts word for word", () => {
    expect(readme).toContain(VISUAL_READ_SYSTEM_PROMPT);
    expect(readme).toContain(ANALYSIS_SYSTEM_PROMPT);
  });
});
