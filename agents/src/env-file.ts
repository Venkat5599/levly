// The repository's .env decides which model the agents use. Bun's --env-file does not override
// variables already set in the shell, so a global LLM_MODEL (for another project) would silently
// win. Importing this module first applies the LLM_* settings from the repository .env over the
// shell's. Other variables are left alone.
const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
const path = process.getBuiltinModule("node:path") as typeof import("node:path");

export function llmOverrides(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(LLM_[A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[2] !== "") out[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
  return out;
}

const file = process.env.LEVLY_ENV_FILE ?? path.join(import.meta.dir, "..", "..", ".env");
if (process.env.LEVLY_ENV_OVERRIDE !== "0" && fs.existsSync(file)) {
  Object.assign(process.env, llmOverrides(fs.readFileSync(file, "utf8")));
}
