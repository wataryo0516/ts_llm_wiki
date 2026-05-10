import { describe, it, expect } from "vitest";
import { VERSION } from "../src/index.js";

describe("smoke", () => {
  it("imports VERSION from src/index", () => {
    expect(VERSION).toBe("0.1.0");
  });

  it("basic arithmetic works", () => {
    expect(1 + 1).toBe(2);
  });
});
