// The only module that asks macOS which app is in front, and the one other place src/ runs a
// program (biome.json exempts it from lint/no-bun-spawn.grit): it waits for lsappinfo to answer.
const TERMINALS = new Set(["com.superlogical.rex", "com.umputun.agterm", "com.apple.Terminal", "com.googlecode.iterm2", "com.mitchellh.ghostty"]);

async function lsappinfo(args: string[]): Promise<string | null> {
  try {
    const p = Bun.spawn(["lsappinfo", ...args], { stdout: "pipe", stderr: "ignore" });
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    return code === 0 ? out : null;
  } catch {
    return null;
  }
}

// null where lsappinfo is missing or fails: Linux, a sandbox.
export async function terminalInFront(): Promise<boolean | null> {
  const asn = (await lsappinfo(["front"]))?.trim();
  if (!asn) return null;
  const bundle = (await lsappinfo(["info", "-only", "bundleID", asn]))?.match(/(?:bundleID|"CFBundleIdentifier")="([^"]+)"/)?.[1];
  return bundle === undefined ? null : TERMINALS.has(bundle);
}
