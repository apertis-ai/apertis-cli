import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initCommand, type InitDeps } from "../src/commands/init.js";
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

function init(key: string, confirm: InitDeps["confirm"] = async () => true): Promise<number> {
  return initCommand({ skipCli: true, skipSkills: true }, {
    env: { HOME: home, SHELL: "/bin/zsh", PATH: "", APERTIS_API_KEY: key },
    run: () => 0,
    promptKey: async () => key,
    confirm,
    verifyKey: async () => {},
    out: () => {},
  });
}

function fresh(): void {
  home = mkdtempSync(join(tmpdir(), "apertis-uninstall-"));
  mkdirSync(join(home, ".claude"));
  process.env.HOME = home;
  lines = [];
  calls = [];
}

beforeEach(async () => {
  savedHome = process.env.HOME;
  fresh();
  writeFileSync(join(home, ".zshrc"), "export A=1\nalias ll='ls -l'\n");
  await init(KEY);
});

afterEach(() => {
  process.env.HOME = savedHome;
  rmSync(home, { recursive: true, force: true });
});

describe("apertis uninstall", () => {
  it("removes the skills, the profile block and the key files, and nothing else", async () => {
    expect(await uninstallCommand({ yes: true }, deps())).toBe(0);
    expect(calls).toEqual([
      { cmd: "npx", args: ["-y", "skills@1.10.1", "remove", "apertis-ai/apertis-skills", "-g", "-y"] },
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

  it("keeps a config.json that init did not write", async () => {
    rmSync(home, { recursive: true, force: true });
    fresh();
    mkdirSync(join(home, ".apertis"));
    const mine = { apiKey: "sk-mineKEY0123456789abcdefWXYZ", baseUrl: "https://x/v1" };
    writeFileSync(join(home, ".apertis", "config.json"), JSON.stringify(mine));
    await init(KEY, async (q) => !q.startsWith("Replace"));
    await uninstallCommand({ yes: true, skipSkills: true }, deps());
    expect(JSON.parse(readFileSync(join(home, ".apertis", "config.json"), "utf8"))).toEqual(mine);
    expect(existsSync(join(home, ".apertis", "env"))).toBe(false);
  });

  it("removes only the key init wrote into an existing config.json", async () => {
    rmSync(home, { recursive: true, force: true });
    fresh();
    mkdirSync(join(home, ".apertis"));
    writeFileSync(join(home, ".apertis", "config.json"), JSON.stringify({ apiKey: "sk-mineKEY0123456789abcdefWXYZ", baseUrl: "https://x/v1" }));
    await init(KEY);
    await init(KEY);
    await uninstallCommand({ yes: true, skipSkills: true }, deps());
    expect(JSON.parse(readFileSync(join(home, ".apertis", "config.json"), "utf8"))).toEqual({ baseUrl: "https://x/v1" });
  });

  it("removes every block, and reports a block it cannot remove", async () => {
    const zshrc = join(home, ".zshrc");
    writeFileSync(zshrc, readFileSync(zshrc, "utf8") + "# >>> apertis >>>\nx\n# <<< apertis <<<\n");
    writeFileSync(join(home, ".bashrc"), "keep\n# >>> apertis >>>\nno end marker\n");
    expect(await uninstallCommand({ yes: true, skipSkills: true }, deps())).toBe(1);
    expect(readFileSync(zshrc, "utf8")).toBe("export A=1\nalias ll='ls -l'\n");
    expect(lines.join("\n")).toMatch(/env\s+\S*failed.*\.bashrc/);
  });

  it("keeps bytes that are not UTF-8", async () => {
    const zshrc = join(home, ".zshrc");
    const raw = Buffer.concat([Buffer.from("# "), Buffer.from([0xe9]), Buffer.from("\n")]);
    writeFileSync(zshrc, Buffer.concat([raw, Buffer.from("# >>> apertis >>>\nx\n# <<< apertis <<<\n")]));
    await uninstallCommand({ yes: true, skipSkills: true }, deps());
    expect(readFileSync(zshrc).equals(raw)).toBe(true);
  });

  it("deletes a profile file init created and keeps one it only edited", async () => {
    const created = join(home, ".zshrc");
    rmSync(created);
    rmSync(join(home, ".apertis"), { recursive: true });
    await init(KEY);
    expect(readFileSync(created, "utf8")).toContain("# >>> apertis >>>");
    await uninstallCommand({ yes: true, skipSkills: true }, deps());
    expect(existsSync(created)).toBe(false);
  });

  it("exits non-zero when removing the skills fails", async () => {
    expect(await uninstallCommand({ yes: true }, deps({ run: () => 1 }))).toBe(1);
  });
});
