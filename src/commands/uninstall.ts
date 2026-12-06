import { existsSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { configDir, configPath } from "../lib/config.js";
import { SKILLS_SOURCE, childEnv, hasBlock, removeBlock, type Runner } from "../lib/install.js";
import { summary, type Step } from "../lib/format.js";

export interface UninstallOptions {
  yes?: boolean;
  skipSkills?: boolean;
}

export interface UninstallDeps {
  env: NodeJS.ProcessEnv;
  run: Runner;
  confirm: (question: string) => Promise<boolean>;
  out: (line: string) => void;
}

export async function uninstallCommand(opts: UninstallOptions, deps: UninstallDeps): Promise<number> {
  const { out } = deps;
  if (!opts.yes && !(await deps.confirm("Remove the Apertis skills, key files and shell setup?"))) {
    out("Nothing removed.");
    return 0;
  }
  const steps: Step[] = [];
  const home = homedir();

  if (opts.skipSkills) {
    steps.push({ name: "skills", status: "skipped", detail: "--skip-skills" });
  } else {
    const args = ["-y", "skills", "remove", SKILLS_SOURCE, "-g", "-y"];
    steps.push(
      deps.run("npx", args, childEnv(deps.env)) === 0
        ? { name: "skills", status: "done", detail: `removed ${SKILLS_SOURCE}` }
        : { name: "skills", status: "failed", detail: `run \`npx ${args.join(" ")}\` yourself` },
    );
  }

  const edited: string[] = [];
  for (const name of [".zshrc", ".bashrc"]) {
    const p = join(home, name);
    if (!existsSync(p)) continue;
    const text = readFileSync(p, "utf8");
    if (!hasBlock(text)) continue;
    writeFileSync(p, removeBlock(text));
    edited.push(p);
  }
  steps.push({
    name: "env",
    status: edited.length ? "done" : "skipped",
    detail: edited.length ? `removed the apertis block from ${edited.join(", ")}` : "no apertis block in .zshrc or .bashrc",
  });

  const dir = configDir();
  const removed = [join(dir, "env"), configPath()].filter((p) => existsSync(p));
  for (const p of removed) rmSync(p);
  if (existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir);
  steps.push({
    name: "key",
    status: removed.length ? "done" : "skipped",
    detail: removed.length ? `deleted ${removed.join(", ")}` : `nothing saved in ${dir}`,
  });

  out(summary(steps));
  out("Last step: npm uninstall -g @apertis/cli");
  return steps.some((s) => s.status === "failed") ? 1 : 0;
}
