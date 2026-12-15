import { describe, expect, it } from "vitest";
import { costOutcome } from "@lpa/shared";

describe("costOutcome (headline wording follows the Primary Action)", () => {
  it.each([
    ["Book a whitening appointment", "bookings"],
    ["Schedule a free consultation", "bookings"],
    ["Buy the starter kit", "sales"],
    ["Start a free trial", "sign-ups"],
    ["Sign up for the newsletter", "sign-ups"],
    ["Request a quote", "enquiries"],
    ["Call us today", "enquiries"],
    ["Download the guide", "downloads"],
  ])("%s -> %s", (action, noun) => {
    expect(costOutcome(action)).toBe(noun);
  });

  it("falls back to visitors when the action is unrecognised", () => {
    expect(costOutcome("Do the thing")).toBe("visitors");
  });
});
