import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, statSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initCommand, type InitDeps } from "../src/commands/init.js";
import { uninstallCommand } from "../src/commands/uninstall.js";
import { addBlock, removeBlock, profilePath, envFileText, BLOCK_BEGIN } from "../src/lib/install.js";

const KEY = "sk-fixtureKEY0123456789abcdefWXYZ";

let home: string;
let savedHome: string | undefined;
let lines: string[];
let calls: Array<{ cmd: string; args: string[]; env: NodeJS.ProcessEnv }>;

function deps(over: Partial<InitDeps> = {}): InitDeps {
  return {
    env: { HOME: home, SHELL: "/bin/zsh", PATH: join(home, "bin"), APERTIS_API_KEY: KEY },
    run: (cmd, args, env) => {
      calls.push({ cmd, args, env });
      return 0;
    },
    promptKey: async () => {
      throw new Error("prompt should not be reached");
    },
    confirm: async () => true,
    verifyKey: async () => {},
    out: (line) => lines.push(line),
    ...over,
  };
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "apertis-init-"));
  mkdirSync(join(home, "bin"));
  mkdirSync(join(home, ".claude"));
  savedHome = process.env.HOME;
  process.env.HOME = home;
  lines = [];
  calls = [];
});

afterEach(() => {
  process.env.HOME = savedHome;
  rmSync(home, { recursive: true, force: true });
});

describe("apertis init", () => {
  it("saves the key, wires the shell, installs the CLI and the skills", async () => {
    writeFileSync(join(home, ".zshrc"), "alias ll='ls -l'\n");
    expect(await initCommand({ yes: true }, deps())).toBe(0);

    const cfg = join(home, ".apertis", "config.json");
    const env = join(home, ".apertis", "env");
    expect(JSON.parse(readFileSync(cfg, "utf8")).apiKey).toBe(KEY);
    expect(statSync(cfg).mode & 0o777).toBe(0o600);
    expect(statSync(env).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, ".apertis")).mode & 0o777).toBe(0o700);
    expect(readFileSync(env, "utf8")).toBe(`export APERTIS_API_KEY='${KEY}'\n`);
    expect(readFileSync(join(home, ".zshrc"), "utf8")).toContain(BLOCK_BEGIN);

    expect(calls.map((c) => c.cmd)).toEqual(["npm", "npx"]);
    expect(calls[0]!.args).toEqual(["install", "-g", "@apertis/cli@0.2.0"]);
    expect(calls[1]!.args).toEqual([
      "-y", "skills@1.10.1", "add", "apertis-ai/apertis-skills", "-g", "-y", "-a", "claude-code",
    ]);
    expect(calls[1]!.env.DISABLE_TELEMETRY).toBe("1");
    expect(calls[0]!.env.DISABLE_TELEMETRY).toBeUndefined();
  });

  it("never puts the key in output, a child's argv or a child's environment", async () => {
    await initCommand({ yes: true, agent: "claude-code,codex,cursor" }, deps());
    await initCommand(
      { yes: true },
      deps({ verifyKey: async () => { throw new Error(`401 for Bearer ${KEY}`); } }),
    );
    await uninstallCommand({ yes: true }, {
      env: { HOME: home, APERTIS_API_KEY: KEY },
      run: (cmd, args, env) => { calls.push({ cmd, args, env }); return 0; },
      confirm: async () => true,
      out: (line) => lines.push(line),
    });

    expect(calls.length).toBeGreaterThan(0);
    const seen = JSON.stringify({ lines, calls });
    expect(seen).not.toContain(KEY);
    expect(seen).not.toContain(KEY.slice(3, -4));
    for (const c of calls) expect(c.env.APERTIS_API_KEY).toBeUndefined();
  });

  it("prompts for the key when APERTIS_API_KEY is unset", async () => {
    const d = deps({ promptKey: async () => KEY });
    delete d.env.APERTIS_API_KEY;
    expect(await initCommand({ yes: true, skipCli: true, skipSkills: true }, d)).toBe(0);
    expect(JSON.parse(readFileSync(join(home, ".apertis", "config.json"), "utf8")).apiKey).toBe(KEY);
  });

  it("refuses --key, which would land in shell history", async () => {
    await expect(initCommand({ key: KEY }, deps())).rejects.toThrow(/does not take --key/);
  });

  it("stops before writing anything when the key is rejected", async () => {
    const code = await initCommand(
      { yes: true },
      deps({ verifyKey: async () => { throw new Error("401 Unauthorized"); } }),
    );
    expect(code).toBe(1);
    expect(existsSync(join(home, ".apertis"))).toBe(false);
    expect(calls).toEqual([]);
    expect(lines.join("\n")).toMatch(/failed.*not accepted/);
  });

  it("refuses a value that is not an sk- key", async () => {
    const d = deps();
    d.env.APERTIS_API_KEY = "hello; rm -rf ~";
    expect(await initCommand({ yes: true }, d)).toBe(1);
    expect(existsSync(join(home, ".apertis"))).toBe(false);
  });

  it("is idempotent: a second run leaves one profile block", async () => {
    await initCommand({ yes: true }, deps());
    await initCommand({ yes: true }, deps());
    const text = readFileSync(join(home, ".zshrc"), "utf8");
    expect(text.split(BLOCK_BEGIN).length - 1).toBe(1);
  });

  it("reports a failed step and exits non-zero", async () => {
    const code = await initCommand({ yes: true }, deps({ run: (cmd) => (cmd === "npm" ? 243 : 0) }));
    expect(code).toBe(1);
    expect(lines.join("\n")).toMatch(/cli\s+\S*failed/);
  });

  it("skips the skills when no agent is detected", async () => {
    rmSync(join(home, ".claude"), { recursive: true });
    expect(await initCommand({ yes: true }, deps())).toBe(0);
    expect(calls.map((c) => c.cmd)).toEqual(["npm"]);
    expect(lines.join("\n")).toMatch(/no agent detected/);
  });

  it("changes nothing with --dry-run", async () => {
    expect(await initCommand({ dryRun: true }, deps())).toBe(0);
    expect(existsSync(join(home, ".apertis"))).toBe(false);
    expect(calls).toEqual([]);
  });

  it("keeps the saved key when the user declines to replace it", async () => {
    await initCommand({ yes: true, skipCli: true, skipSkills: true }, deps());
    const other = "sk-otherKEY0123456789abcdefWXYZ";
    const d = deps({ confirm: async (q) => !q.startsWith("Replace") });
    d.env.APERTIS_API_KEY = other;
    await initCommand({ skipCli: true, skipSkills: true }, d);
    expect(JSON.parse(readFileSync(join(home, ".apertis", "config.json"), "utf8")).apiKey).toBe(KEY);
    expect(readFileSync(join(home, ".apertis", "env"), "utf8")).toContain(KEY);
  });
});

describe("saved keys and shells", () => {
  it("replaces a saved key that could break the env file instead of reusing it", async () => {
    mkdirSync(join(home, ".apertis"));
    writeFileSync(join(home, ".apertis", "config.json"), JSON.stringify({ apiKey: "sk-abc'; echo INJECTED; #" }));
    const d = deps({ confirm: async () => false });
    expect(await initCommand({ skipCli: true, skipSkills: true }, d)).toBe(0);
    expect(readFileSync(join(home, ".apertis", "env"), "utf8")).toBe(`export APERTIS_API_KEY='${KEY}'\n`);
  });

  it("envFileText refuses a value with shell syntax", () => {
    expect(() => envFileText("sk-a'b")).toThrow(/refusing/);
  });

  it("uses .bash_profile for bash on macOS and .bashrc elsewhere", () => {
    expect(profilePath(home, { SHELL: "/bin/bash" }, "darwin")).toBe(join(home, ".bash_profile"));
    writeFileSync(join(home, ".profile"), "export P=1\n");
    expect(profilePath(home, { SHELL: "/bin/bash" }, "darwin")).toBe(join(home, ".profile"));
    expect(profilePath("/h", { SHELL: "/bin/bash" }, "linux")).toBe("/h/.bashrc");
    expect(profilePath("/h", { SHELL: "/bin/zsh" }, "darwin")).toBe("/h/.zshrc");
    expect(profilePath("/h", { SHELL: "/usr/bin/fish" }, "linux")).toBeNull();
  });
});

describe("profile block", () => {
  it("removeBlock undoes addBlock byte for byte", () => {
    for (const before of ["", "export A=1\n", "export A=1", "a\n# >>> other >>>\nb\n"]) {
      expect(removeBlock(addBlock(before, "/h/.apertis/env"))).toBe(before.endsWith("\n") || before === "" ? before : before + "\n");
    }
  });
});
