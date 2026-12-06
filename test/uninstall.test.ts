import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initCommand } from "../src/commands/init.js";
import { uninstallCommand, type UninstallDeps } from "../src/commands/uninstall.js";

const KEY = "sk-fixtureKEY0123456789abcdefWXYZ";

let home: string;
let savedHome: string | undefined;
let lines: string[];
let calls: Array<{ cmd: string; args: string[] }>;

function deps(over: Partial<UninstallDeps> = {}): UninstallDeps {
  return {
    env: { HOME: home },
    run: (cmd, args) => {
      calls.push({ cmd, args });
      return 0;
    },
    confirm: async () => true,
    out: (line) => lines.push(line),
    ...over,
  };
}

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "apertis-uninstall-"));
  mkdirSync(join(home, ".claude"));
  savedHome = process.env.HOME;
  process.env.HOME = home;
  lines = [];
  calls = [];
  writeFileSync(join(home, ".zshrc"), "export A=1\nalias ll='ls -l'\n");
  await initCommand({ yes: true }, {
    env: { HOME: home, SHELL: "/bin/zsh", PATH: "", APERTIS_API_KEY: KEY },
    run: () => 0,
    promptKey: async () => KEY,
    confirm: async () => true,
    verifyKey: async () => {},
    out: () => {},
  });
});

afterEach(() => {
  process.env.HOME = savedHome;
  rmSync(home, { recursive: true, force: true });
});

describe("apertis uninstall", () => {
  it("removes the skills, the profile block and the key files, and nothing else", async () => {
    expect(await uninstallCommand({ yes: true }, deps())).toBe(0);
    expect(calls).toEqual([
      { cmd: "npx", args: ["-y", "skills", "remove", "apertis-ai/apertis-skills", "-g", "-y"] },
    ]);
    expect(readFileSync(join(home, ".zshrc"), "utf8")).toBe("export A=1\nalias ll='ls -l'\n");
    expect(existsSync(join(home, ".apertis"))).toBe(false);
    expect(lines.at(-1)).toBe("Last step: npm uninstall -g @apertis/cli");
  });

  it("keeps a directory that holds other files", async () => {
    writeFileSync(join(home, ".apertis", "notes.txt"), "mine");
    await uninstallCommand({ yes: true, skipSkills: true }, deps());
    expect(existsSync(join(home, ".apertis", "notes.txt"))).toBe(true);
    expect(existsSync(join(home, ".apertis", "config.json"))).toBe(false);
    expect(calls).toEqual([]);
  });

  it("removes nothing when the user declines", async () => {
    expect(await uninstallCommand({}, deps({ confirm: async () => false }))).toBe(0);
    expect(existsSync(join(home, ".apertis", "config.json"))).toBe(true);
    expect(calls).toEqual([]);
  });

  it("exits non-zero when removing the skills fails", async () => {
    expect(await uninstallCommand({ yes: true }, deps({ run: () => 1 }))).toBe(1);
  });
});
