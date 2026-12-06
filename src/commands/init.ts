import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ApertisClient } from "../lib/client.js";
import {
  configDir,
  configPath,
  readConfigFile,
  writeConfigFile,
  DEFAULT_BASE_URL,
} from "../lib/config.js";
import { AGENTS, detectAgents, parseAgents, type AgentInfo } from "../lib/agents.js";
import {
  KEY_PATTERN,
  childEnv,
  SKILLS_SOURCE,
  VERSION,
  addBlock,
  readMarker,
  skillsEnv,
  writeMarker,
  SKILLS_CLI,
  confirmTty,
  envFileText,
  hasBlock,
  profilePath,
  promptHidden,
  spawnRunner,
  type Runner,
} from "../lib/install.js";
import { maskKey, redactSecrets, summary, type Step } from "../lib/format.js";

export interface InitOptions {
  key?: string;
  baseUrl?: string;
  yes?: boolean;
  agent?: string;
  skipCli?: boolean;
  skipSkills?: boolean;
  verify?: boolean;
  dryRun?: boolean;
}

export interface InitDeps {
  env: NodeJS.ProcessEnv;
  run: Runner;
  promptKey: () => Promise<string>;
  confirm: (question: string) => Promise<boolean>;
  verifyKey: (apiKey: string, baseUrl: string) => Promise<void>;
  out: (line: string) => void;
}

export function defaultInitDeps(): InitDeps {
  return {
    env: process.env,
    run: spawnRunner,
    promptKey: () => promptHidden("Apertis API key (input hidden): "),
    confirm: confirmTty,
    verifyKey: async (apiKey, baseUrl) => {
      await new ApertisClient({ apiKey, baseUrl, keySource: "env" }).getModels();
    },
    out: (line) => console.log(line),
  };
}

export async function initCommand(opts: InitOptions, deps: InitDeps): Promise<number> {
  if (opts.key) {
    throw new Error(
      "init does not take --key, which would land in your shell history. " +
        "Set APERTIS_API_KEY or answer the prompt.",
    );
  }
  const { env, out } = deps;
  const home = homedir();
  const steps: Step[] = [];
  const ask = (q: string): Promise<boolean> =>
    opts.yes ? Promise.resolve(true) : deps.confirm(q);
  const agents: AgentInfo[] = opts.agent ? parseAgents(opts.agent) : detectAgents(home, env);
  const envPath = join(configDir(), "env");
  const profile = profilePath(home, env);
  const cliEnv = childEnv(env);
  const cliArgs = ["install", "-g", `@apertis/cli@${VERSION}`];
  const skillsArgs = ["-y", SKILLS_CLI, "add", SKILLS_SOURCE, "-g", "-y", "-a", ...agents.map((a) => a.id)];

  if (opts.dryRun) {
    out("init --dry-run: nothing is written or installed.");
    out(`  key      APERTIS_API_KEY or a hidden prompt, saved to ${configPath()} (0600)`);
    out(`  env      ${envPath} (0600)` + (profile ? `, sourced from ${profile}` : ""));
    out(opts.skipCli ? "  cli      skipped (--skip-cli)" : `  cli      npm ${cliArgs.join(" ")}`);
    out(
      opts.skipSkills
        ? "  skills   skipped (--skip-skills)"
        : agents.length
          ? `  skills   npx ${skillsArgs.join(" ")}`
          : `  skills   no agent detected (${AGENTS.map((a) => a.id).join(", ")}); use --agent`,
    );
    return 0;
  }

  let key = env.APERTIS_API_KEY?.trim() || (await deps.promptKey());
  if (!KEY_PATTERN.test(key)) {
    steps.push({ name: "key", status: "failed", detail: "the key must start with sk- (get one at https://apertis.ai)" });
    out(summary(steps));
    return 1;
  }
  const saved = readConfigFile();
  const baseUrl = opts.baseUrl || env.APERTIS_BASE_URL || saved?.baseUrl || DEFAULT_BASE_URL;
  if (opts.verify !== false) {
    try {
      await deps.verifyKey(key, baseUrl);
    } catch (err) {
      const msg = redactSecrets((err as Error).message.split(key).join(maskKey(key)));
      steps.push({ name: "key", status: "failed", detail: `${maskKey(key)} was not accepted: ${msg}` });
      out(summary(steps));
      return 1;
    }
  }
  const prev = readMarker();
  const hadConfig = existsSync(configPath());
  const reusable = saved?.apiKey && KEY_PATTERN.test(saved.apiKey) ? saved.apiKey : undefined;
  let wroteKey = false;
  if (reusable && reusable !== key && !(await ask(`Replace the saved key ${maskKey(reusable)}?`))) {
    key = reusable;
    steps.push({ name: "key", status: "skipped", detail: `kept the saved key ${maskKey(key)}` });
  } else {
    writeConfigFile({ apiKey: key, ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}) });
    wroteKey = true;
    steps.push({ name: "key", status: "done", detail: `${maskKey(key)} saved to ${configPath()}` });
  }
  chmodSync(configDir(), 0o700);
  if (existsSync(envPath)) chmodSync(envPath, 0o600);
  writeFileSync(envPath, envFileText(key), { mode: 0o600 });
  chmodSync(envPath, 0o600);
  let createdProfile: string | undefined;
  if (!profile) {
    steps.push({ name: "env", status: "skipped", detail: `add \`. "${envPath}"\` to your shell startup file` });
  } else {
    try {
      const text = existsSync(profile) ? readFileSync(profile, "latin1") : "";
      if (hasBlock(text)) {
        steps.push({ name: "env", status: "done", detail: `${profile} already loads ${envPath}` });
      } else if (await ask(`Load APERTIS_API_KEY in new shells by adding two lines to ${profile}?`)) {
        if (!existsSync(profile)) createdProfile = profile;
        writeFileSync(profile, addBlock(text, envPath), "latin1");
        steps.push({ name: "env", status: "done", detail: `${profile} loads ${envPath}; open a new terminal` });
      } else {
        steps.push({ name: "env", status: "skipped", detail: `add \`. "${envPath}"\` to ${profile}` });
      }
    } catch (err) {
      steps.push({
        name: "env",
        status: "failed",
        detail: `could not edit ${profile} (${(err as Error).message}); add \`. "${envPath}"\` yourself`,
      });
    }
  }

  const keepProfile = prev?.createdProfile ?? createdProfile;
  writeMarker({
    createdConfig: prev ? prev.createdConfig : !hadConfig,
    wroteKey: (prev?.wroteKey ?? false) || wroteKey,
    ...(keepProfile ? { createdProfile: keepProfile } : {}),
  });

  const child = skillsEnv(env);
  if (opts.skipCli) {
    steps.push({ name: "cli", status: "skipped", detail: "--skip-cli" });
  } else if (deps.run("npm", cliArgs, cliEnv) === 0) {
    steps.push({ name: "cli", status: "done", detail: `apertis ${VERSION} installed globally` });
  } else {
    steps.push({ name: "cli", status: "failed", detail: `run \`npm ${cliArgs.join(" ")}\` yourself (it may need sudo)` });
  }

  if (opts.skipSkills) {
    steps.push({ name: "skills", status: "skipped", detail: "--skip-skills" });
  } else if (!agents.length) {
    steps.push({
      name: "skills",
      status: "skipped",
      detail: `no agent detected; rerun with --agent ${AGENTS.map((a) => a.id).join(",")}`,
    });
  } else if (deps.run("npx", skillsArgs, child) === 0) {
    steps.push({ name: "skills", status: "done", detail: `installed for ${agents.map((a) => a.name).join(", ")}` });
  } else {
    steps.push({ name: "skills", status: "failed", detail: `run \`npx ${skillsArgs.join(" ")}\` yourself` });
  }

  out(summary(steps));
  return steps.some((s) => s.status === "failed") ? 1 : 0;
}
