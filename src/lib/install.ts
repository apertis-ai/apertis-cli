import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { basename, join } from "node:path";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { configDir } from "./config.js";

export const VERSION = "0.2.0";
export const SKILLS_SOURCE = "apertis-ai/apertis-skills";
export const SKILLS_CLI = "skills@1.10.1";
export const PROFILE_FILES = [".zshrc", ".bashrc", ".bash_profile", ".bash_login", ".profile"];
export const BLOCK_BEGIN = "# >>> apertis >>>";
export const BLOCK_END = "# <<< apertis <<<";
export const KEY_PATTERN = /^sk-[A-Za-z0-9_-]+$/;

export type Runner = (cmd: string, args: string[], env: NodeJS.ProcessEnv) => number;

export function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { APERTIS_API_KEY: _drop, ...rest } = env;
  return rest;
}

export function skillsEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...childEnv(env), DISABLE_TELEMETRY: "1" };
}

export interface InitMarker {
  createdConfig: boolean;
  wroteKey: boolean;
  createdProfile?: string;
}

export function markerPath(): string {
  return join(configDir(), "init.json");
}

export function readMarker(): InitMarker | null {
  try {
    const m = JSON.parse(readFileSync(markerPath(), "utf8")) as Partial<InitMarker>;
    return {
      createdConfig: m.createdConfig === true,
      wroteKey: m.wroteKey === true,
      ...(typeof m.createdProfile === "string" ? { createdProfile: m.createdProfile } : {}),
    };
  } catch {
    return null;
  }
}

export function writeMarker(m: InitMarker): void {
  writeFileSync(markerPath(), JSON.stringify(m) + "\n", { mode: 0o600 });
}

export function removeMarker(): void {
  if (existsSync(markerPath())) rmSync(markerPath());
}

export const spawnRunner: Runner = (cmd, args, env) => {
  const r = spawnSync(cmd, args, {
    stdio: "inherit",
    env,
    shell: process.platform === "win32",
  });
  return r.status ?? 1;
};

export function envFileText(key: string): string {
  if (!KEY_PATTERN.test(key)) throw new Error("refusing to write a key that is not sk- plus letters, digits, _ or -");
  return `export APERTIS_API_KEY='${key}'\n`;
}

export function profileBlock(envPath: string): string {
  return `${BLOCK_BEGIN}\n[ -f "${envPath}" ] && . "${envPath}"\n${BLOCK_END}\n`;
}

export function hasBlock(text: string): boolean {
  return text.includes(BLOCK_BEGIN);
}

export function addBlock(text: string, envPath: string): string {
  if (hasBlock(text)) return text;
  const sep = text === "" || text.endsWith("\n") ? "" : "\n";
  return text + sep + profileBlock(envPath);
}

export function removeBlock(text: string): string {
  const start = text.indexOf(BLOCK_BEGIN);
  if (start < 0) return text;
  const endMark = text.indexOf(BLOCK_END, start);
  if (endMark < 0) return text;
  let end = endMark + BLOCK_END.length;
  if (text[end] === "\n") end += 1;
  return text.slice(0, start) + text.slice(end);
}

export function profilePath(
  home: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): string | null {
  if (platform === "win32") return null;
  const shell = basename(env.SHELL ?? "");
  if (shell === "zsh") return join(home, ".zshrc");
  if (shell === "bash" && platform !== "darwin") return join(home, ".bashrc");
  if (shell === "bash") {
    const login = [".bash_profile", ".bash_login", ".profile"].map((f) => join(home, f));
    return login.find((p) => existsSync(p)) ?? login[0]!;
  }
  return null;
}

export function promptHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    return Promise.reject(
      new Error("No terminal to prompt on. Set APERTIS_API_KEY and run init again."),
    );
  }
  return new Promise((resolve, reject) => {
    let buf = "";
    const done = (): void => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stderr.write("\n");
    };
    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          done();
          resolve(buf.trim());
          return;
        }
        if (ch === "\u0003") {
          done();
          reject(new Error("Cancelled."));
          return;
        }
        buf = ch === "\u007f" || ch === "\b" ? buf.slice(0, -1) : buf + ch;
      }
    };
    process.stderr.write(question);
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.resume();
    stdin.on("data", onData);
  });
}

export async function confirmTty(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const answer = await new Promise<string>((r) => rl.question(`${question} [y/N] `, r));
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}
