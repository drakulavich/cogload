import { expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "../../.github/scripts/ci/same-tree.sh");
const PASSED = { conclusion: "success" };
const SKIPPED = { conclusion: "skipped" };

// `gh api <path> --jq <filter>` over these answers, in the shape of GitHub's REST API (2022-11-28).
const FAKE_GH = `#!/usr/bin/env bash
file="$ANSWERS/$(printf '%s' "$2" | tr '/?&=' '____').json"
[ -f "$file" ] || { echo "gh: HTTP 403" >&2; exit 1; }
jq -r "$4" "$file"
`;

async function sameTree(o: { mainTree: string; headTree: string; checks: unknown[]; pulls?: unknown[] | null; behind?: number }): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "cogload-same-tree-"));
  try {
    await Bun.write(join(dir, "gh"), FAKE_GH);
    await chmod(join(dir, "gh"), 0o755);
    const answer = (path: string, body: unknown) => Bun.write(join(dir, `repos_o_r_${path.replace(/[/?&=]/g, "_")}.json`), JSON.stringify(body));
    const pulls = o.pulls === undefined ? [{ merged_at: "2026-12-24T10:00:00Z", head: { sha: "head" } }] : o.pulls;
    if (pulls !== null) await answer("commits/main/pulls", pulls);
    await answer("git/commits/main", { tree: { sha: o.mainTree }, parents: [{ sha: "before" }] });
    await answer("git/commits/head", { tree: { sha: o.headTree } });
    await answer("compare/before...head", { behind_by: o.behind ?? 0 });
    await answer("commits/head/check-runs?check_name=check&per_page=100", { check_runs: o.checks });
    const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, ANSWERS: dir, GITHUB_REPOSITORY: "o/r", GITHUB_SHA: "main" };
    return Bun.spawnSync([SCRIPT], { env }).stdout.toString();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("main skips the tree its PR passed, a draft's skipped check beside the real one", async () => {
  expect(await sameTree({ mainTree: "t1", headTree: "t1", checks: [SKIPPED, PASSED] })).toBe("same=true\n");
});

test("main runs in full when the trees differ", async () => {
  expect(await sameTree({ mainTree: "t2", headTree: "t1", checks: [PASSED] })).toBe("same=false\n");
});

test("main runs in full when the PR's check never succeeded", async () => {
  expect(await sameTree({ mainTree: "t1", headTree: "t1", checks: [SKIPPED] })).toBe("same=false\n");
});

test("main runs in full for a commit without a PR and when the API refuses", async () => {
  expect(await sameTree({ mainTree: "t1", headTree: "t1", checks: [PASSED], pulls: [] })).toBe("same=false\n");
  expect(await sameTree({ mainTree: "t1", headTree: "t1", checks: [PASSED], pulls: null })).toBe("same=false\n");
});

test("main runs in full when the only PR with the commit is not merged", async () => {
  const pulls = [{ merged_at: null, head: { sha: "head" } }];
  expect(await sameTree({ mainTree: "t1", headTree: "t1", checks: [PASSED], pulls })).toBe("same=false\n");
});

test("main runs in full when the PR's head lacked a commit of main, so its check ran on another tree", async () => {
  expect(await sameTree({ mainTree: "t1", headTree: "t1", checks: [PASSED], behind: 2 })).toBe("same=false\n");
});
