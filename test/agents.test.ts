import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectAgents, parseAgents } from "../src/lib/agents.js";

let home: string;
let bin: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "apertis-agents-"));
  bin = join(home, "bin");
  mkdirSync(bin);
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("detectAgents", () => {
  it("finds nothing on a bare machine", () => {
    expect(detectAgents(home, { PATH: bin })).toEqual([]);
  });

  it("detects an agent by its binary on PATH", () => {
    writeFileSync(join(bin, "codex"), "");
    chmodSync(join(bin, "codex"), 0o755);
    expect(detectAgents(home, { PATH: bin }).map((a) => a.id)).toEqual(["codex"]);
  });

  it("detects an agent by its config directory", () => {
    mkdirSync(join(home, ".claude"));
    mkdirSync(join(home, ".cursor"));
    expect(detectAgents(home, { PATH: bin }).map((a) => a.id)).toEqual([
      "claude-code",
      "cursor",
    ]);
  });
});

describe("parseAgents", () => {
  it("accepts the supported ids", () => {
    expect(parseAgents("claude-code, cursor").map((a) => a.id)).toEqual([
      "claude-code",
      "cursor",
    ]);
  });

  it("refuses an unknown id", () => {
    expect(() => parseAgents("vim")).toThrow(/Unknown agent "vim"/);
  });
});
