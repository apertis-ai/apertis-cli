import { existsSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { configDir, configPath, writeConfigFile } from "../lib/config.js";
import {
  PROFILE_FILES,
  SKILLS_CLI,
  SKILLS_SOURCE,
  hasBlock,
  readMarker,
  removeBlock,
  removeMarker,
  skillsEnv,
  type Runner,
} from "../lib/install.js";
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
    const args = ["-y", SKILLS_CLI, "remove", SKILLS_SOURCE, "-g", "-y"];
    steps.push(
      deps.run("npx", args, skillsEnv(deps.env)) === 0
        ? { name: "skills", status: "done", detail: `removed ${SKILLS_SOURCE}` }
        : { name: "skills", status: "failed", detail: `run \`npx ${args.join(" ")}\` yourself` },
    );
  }

  const marker = readMarker();
  const edited: string[] = [];
  const stuck: string[] = [];
  for (const name of PROFILE_FILES) {
    const p = join(home, name);
    try {
      if (!existsSync(p)) continue;
      const text = readFileSync(p, "latin1");
      if (!hasBlock(text)) continue;
      let after = text;
      for (let next = removeBlock(after); next !== after; next = removeBlock(after)) after = next;
      if (after === "" && marker?.createdProfile === p) rmSync(p);
      else if (after !== text) writeFileSync(p, after, "latin1");
      (hasBlock(after) ? stuck : edited).push(p);
    } catch {
      stuck.push(p);
    }
  }
  steps.push(
    stuck.length
      ? { name: "env", status: "failed", detail: `remove the lines between "# >>> apertis >>>" and "# <<< apertis <<<" in ${stuck.join(", ")} yourself` }
      : edited.length
        ? { name: "env", status: "done", detail: `removed the apertis block from ${edited.join(", ")}` }
        : { name: "env", status: "skipped", detail: `no apertis block in ${PROFILE_FILES.join(", ")}` },
  );

  const removed: string[] = [];
  const envFile = join(configDir(), "env");
  if (existsSync(envFile)) {
    rmSync(envFile);
    removed.push(envFile);
  }
  if (marker?.createdConfig && existsSync(configPath())) {
    rmSync(configPath());
    removed.push(configPath());
  } else if (marker?.wroteKey && existsSync(configPath())) {
    writeConfigFile({ apiKey: undefined });
    removed.push(`the key in ${configPath()} (other settings kept)`);
  }
  removeMarker();
  const dir = configDir();
  if (existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir);
  steps.push({
    name: "key",
    status: removed.length ? "done" : "skipped",
    detail: removed.length ? `deleted ${removed.join(", ")}` : `nothing init saved in ${dir}`,
  });

  out(summary(steps));
  out("Last step: npm uninstall -g @apertis/cli");
  return steps.some((s) => s.status === "failed") ? 1 : 0;
}
