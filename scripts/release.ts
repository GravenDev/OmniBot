// Numbers the next release from its commits, shows its changelog and, on a
// yes, creates its signed tag. Pushing the tag stays a step of its own.
//
//   node scripts/release.ts [--ref origin/master] [--as v1.2.3]
//
// The number follows the commits since the last release (prereleases left
// out), as cliff.toml reads them:
//   - a breaking change (`!`, BREAKING CHANGE), whatever its scope but a
//     lone deps, whose body quotes the upstream notes: major, minor while in
//     0.x;
//   - else a `feat` whose scopes are not all tooling (TOOLING_SCOPES of
//     release-notes.ts), or that has none: minor;
//   - else: patch.
// --as tags another version instead, a prerelease for one.
//
// The last release is the remote's: a tag left unpushed here does not count.
// Fetches origin first, for --ref and the commits since that release. The tag is
// annotated and signed by `git tag -s`, with git's own signing settings. Needs
// git and git-cliff (pinned in .mise.toml) and a terminal to answer in.
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import {
  compareTags,
  isPrerelease,
  listTags,
  parseVersion,
  sortTags,
  technicalChangelog,
  TOOLING_SCOPES,
} from "./release-notes.ts";

export type Bump = "major" | "minor" | "patch";

export interface Reason {
  bump: Bump;
  /** The subjects that set it: none for a patch. */
  subjects: string[];
}

const HEADER = /^(\w+)(?:\(([^)]*)\))?(!)?:/;
const BREAKING_BODY = /BREAKING[ -]CHANGE/;

function scopesOf(list: string | undefined): string[] {
  return (list ?? "")
    .split(",")
    .map((scope) => scope.trim())
    .filter(Boolean);
}

/** The bump one commit message asks for, or null when it asks for none. */
export function bumpOf(message: string): Bump | null {
  const [subject = "", ...rest] = message.split("\n");
  // cliff.toml reads BREAKING CHANGE in the body only, commit type or not.
  const breaking = BREAKING_BODY.test(rest.join("\n"));
  const header = HEADER.exec(subject);
  if (!header) return breaking ? "major" : null;
  const [, type, scopeList, bang] = header;
  const scopes = scopesOf(scopeList);
  // Dependency updates alone, as cliff.toml groups them: their body quotes the
  // upstream notes, BREAKING CHANGE included.
  if (scopes.length === 1 && scopes[0] === "deps") return null;
  if (bang || breaking) return "major";
  const tooling =
    scopes.length > 0 && scopes.every((s) => TOOLING_SCOPES.has(s));
  return type === "feat" && !tooling ? "minor" : null;
}

/** The bump a release of these commit messages takes, and the commits why. */
export function releaseBump(messages: string[]): Reason {
  for (const bump of ["major", "minor"] as const) {
    const subjects = messages
      .filter((message) => bumpOf(message) === bump)
      .map((message) => message.split("\n", 1)[0] ?? "");
    if (subjects.length > 0) return { bump, subjects };
  }
  return { bump: "patch", subjects: [] };
}

/** The tag after `last` for a bump; a breaking change in 0.x bumps the minor. */
export function nextTag(last: string, bump: Bump): string {
  const version = parseVersion(last);
  if (!version) throw new Error(`not a version tag: ${last}`);
  const { major, minor, patch } = version;
  if (bump === "major" && major > 0) return `v${major + 1}.0.0`;
  if (bump === "patch") return `v${major}.${minor}.${patch + 1}`;
  return `v${major}.${minor + 1}.0`;
}

/** The tag names in the output of `git ls-remote --tags`. */
export function remoteTags(output: string): string[] {
  return output
    .split("\n")
    .map((line) => line.split("\t")[1] ?? "")
    .filter((ref) => ref.startsWith("refs/tags/") && !ref.endsWith("^{}"))
    .map((ref) => ref.slice("refs/tags/".length));
}

/** The last release among the tags, prereleases left out. */
export function lastRelease(tags: string[]): string | null {
  return (
    sortTags(tags)
      .filter((tag) => !isPrerelease(tag))
      .at(-1) ?? null
  );
}

export function parseArgs(args: string[]): { ref: string; as: string | null } {
  const options = { ref: "origin/master", as: null as string | null };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    const value = args[index + 1];
    if (
      (arg === "--ref" || arg === "--as") &&
      value &&
      !value.startsWith("-")
    ) {
      if (arg === "--ref") options.ref = value;
      else options.as = value;
      index++;
    } else {
      throw new Error(`unknown or incomplete argument: ${arg}`);
    }
  }
  if (options.as !== null && !parseVersion(options.as)) {
    throw new Error(`--as takes a version tag such as v1.2.3: ${options.as}`);
  }
  return options;
}

function git(args: string[]): string {
  // log.showSignature would print signature checks inside the messages read.
  return execFileSync("git", ["-c", "log.showSignature=false", ...args], {
    encoding: "utf8",
    // Renovate's bodies quote the upstream notes: months of them pass the
    // 1 MiB default.
    maxBuffer: 256 * 1024 * 1024,
  }).trim();
}

function isAncestor(older: string, newer: string): boolean {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", older, newer]);
    return true;
  } catch {
    return false;
  }
}

/** Every commit message of the range, oldest first. */
function messagesOf(range: string): string[] {
  return git(["log", "--reverse", "--format=%B%x00", range])
    .split("\0")
    .map((message) => message.trim())
    .filter(Boolean);
}

async function confirm(question: string): Promise<boolean> {
  const prompt = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    return /^(y|yes|o|oui)$/i.test((await prompt.question(question)).trim());
  } finally {
    prompt.close();
  }
}

export async function main(args: string[]): Promise<number> {
  let options: ReturnType<typeof parseArgs>;
  try {
    options = parseArgs(args);
  } catch (error) {
    console.error((error as Error).message);
    return 2;
  }
  git(["fetch", "--quiet", "--tags", "origin"]);
  const commit = git(["rev-parse", "--verify", `${options.ref}^{commit}`]);
  // The remote's tags: a tag left unpushed here is no release.
  const tags = remoteTags(
    git(["ls-remote", "--tags", "--refs", "origin", "refs/tags/v*"])
  );
  const last = lastRelease(tags);
  if (!last) {
    console.error("no release tag yet: give the first one with --as");
    if (!options.as) return 1;
  }
  if (last && !isAncestor(last, commit)) {
    console.error(`${last} is not an ancestor of ${options.ref}`);
    return 1;
  }
  const messages = last ? messagesOf(`${last}..${commit}`) : [];
  if (last && messages.length === 0) {
    console.error(`nothing to release: ${options.ref} is ${last}`);
    return 1;
  }
  const reason = releaseBump(messages);
  const tag = options.as ?? nextTag(last as string, reason.bump);
  if (tags.includes(tag) || listTags().includes(tag)) {
    console.error(`${tag} exists already`);
    return 1;
  }
  if (last && compareTags(tag, last) <= 0) {
    console.error(`${tag} does not come after ${last}`);
    return 1;
  }

  console.log(technicalChangelog(last, commit));
  console.log();
  console.log(
    `${last ?? "(none)"} → ${tag}: ${messages.length} commit(s), ${reason.bump}` +
      (options.as ? ` by the rule, ${tag} asked with --as` : "")
  );
  for (const subject of reason.subjects) console.log(`  ${subject}`);
  console.log(`  on ${git(["log", "-1", "--format=%h %s", commit])}`);

  if (!process.stdin.isTTY) {
    console.error("no terminal to confirm in: nothing tagged");
    return 1;
  }
  if (!(await confirm(`Create the signed tag ${tag}? [y/N] `))) {
    console.error("nothing tagged");
    return 1;
  }
  execFileSync("git", ["tag", "--sign", "--message", tag, tag, commit], {
    stdio: "inherit",
  });
  console.log(`Tagged. To publish and deploy it: git push origin ${tag}`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
