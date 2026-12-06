import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

export interface AgentInfo {
  id: string;
  name: string;
  bins: string[];
  dir: string;
}

export const AGENTS: AgentInfo[] = [
  { id: "claude-code", name: "Claude Code", bins: ["claude"], dir: ".claude" },
  { id: "codex", name: "Codex", bins: ["codex"], dir: ".codex" },
  { id: "cursor", name: "Cursor", bins: ["cursor-agent", "cursor"], dir: ".cursor" },
];

export function onPath(bin: string, env: NodeJS.ProcessEnv): boolean {
  const exts = process.platform === "win32" ? ["", ".cmd", ".exe"] : [""];
  return (env.PATH ?? "")
    .split(delimiter)
    .filter(Boolean)
    .some((dir) => exts.some((ext) => existsSync(join(dir, bin + ext))));
}

export function detectAgents(home: string, env: NodeJS.ProcessEnv): AgentInfo[] {
  return AGENTS.filter(
    (a) => a.bins.some((b) => onPath(b, env)) || existsSync(join(home, a.dir)),
  );
}

export function parseAgents(list: string): AgentInfo[] {
  const ids = list.split(",").map((s) => s.trim()).filter(Boolean);
  return ids.map((id) => {
    const agent = AGENTS.find((a) => a.id === id);
    if (!agent) {
      throw new Error(
        `Unknown agent "${id}". Supported: ${AGENTS.map((a) => a.id).join(", ")}.`,
      );
    }
    return agent;
  });
}
