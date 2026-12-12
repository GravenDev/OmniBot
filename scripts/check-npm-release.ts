// Checks that a package npm serves without provenance is the one its GitHub
// release carries, before its bump is merged by hand.
//
//   node scripts/check-npm-release.ts typescript 7.0.3
//
// Every tarball of the version, and of the platform packages it lists as
// optional dependencies, must match byte for byte (sha256) a file attached to
// the GitHub release of the same version. npm's manifest of each, which pnpm
// installs from, must also say what its package.json says (dependencies,
// binaries, platforms and libc, bundled dependencies, install scripts): npm
// does not bind the two. A token stolen from npm can publish a package; it
// cannot attach it to the project's GitHub release as well.
// Nothing guards against a compromised build that produces both.
//
// Only the packages of SOURCES can be checked. Needs the network (the npm
// registry, the GitHub API) and nothing from node_modules; GITHUB_TOKEN, when
// set, lifts the GitHub API's limit of 60 anonymous requests an hour. Exits 0
// when every tarball matches, 1 otherwise.
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

type Fetch = typeof fetch;

interface ReleaseSource {
  /** The GitHub repository whose releases carry the tarballs. */
  repo: string;
  tag: (version: string) => string;
  /** The packages, among the optional dependencies, built with this one. */
  platforms: RegExp;
  /** The file of the release that holds a package's tarball. */
  asset: (name: string) => string;
}

export const SOURCES: Record<string, ReleaseSource> = {
  // Published by Microsoft's own pipeline, without npm provenance. Its native
  // compiler comes as one @typescript/typescript-<os>-<cpu> package each.
  typescript: {
    repo: "microsoft/TypeScript",
    tag: (version) => `v${version}`,
    platforms: /^@typescript\/typescript-/,
    asset: (name) => `${name.replace(/^@typescript\//, "")}.tgz`,
  },
};

const REGISTRY = "https://registry.npmjs.org";

export interface Outcome {
  name: string;
  /** Null when the package's tarball matches its release file. */
  problem: string | null;
}

async function json(fetchImpl: Fetch, url: string, headers = {}) {
  const response = await fetchImpl(url, { headers });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json() as Promise<Record<string, unknown>>;
}

/** What pnpm installs a package with: read from the registry's manifest. */
interface Manifest {
  name?: string;
  dist?: { tarball?: string };
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  bin?: string | Record<string, string>;
  os?: string[];
  cpu?: string[];
  libc?: string[];
  bundleDependencies?: string[] | boolean;
  scripts?: Record<string, string>;
  hasInstallScript?: boolean;
}

function manifest(fetchImpl: Fetch, name: string, version: string) {
  return json(fetchImpl, `${REGISTRY}/${name}/${version}`) as Promise<Manifest>;
}

/** The release's files, name → sha256 in hex, as GitHub computed it. */
async function releaseDigests(
  fetchImpl: Fetch,
  source: ReleaseSource,
  version: string,
  token: string | undefined
): Promise<Map<string, string>> {
  const release = (await json(
    fetchImpl,
    `https://api.github.com/repos/${source.repo}/releases/tags/${source.tag(version)}`,
    {
      Accept: "application/vnd.github+json",
      ...(token && { Authorization: `Bearer ${token}` }),
    }
  )) as { assets?: { name: string; digest?: string | null }[] };
  return new Map(
    (release.assets ?? []).flatMap(({ name, digest }) =>
      digest?.startsWith("sha256:") ? [[name, digest.slice(7)]] : []
    )
  );
}

/** Where the registry keeps a version's tarball: `<name>/-/<unscoped>-<version>.tgz`. */
function tarballUrl(name: string, version: string): string {
  return `${REGISTRY}/${name}/-/${name.replace(/^@[^/]+\//, "")}-${version}.tgz`;
}

async function download(fetchImpl: Fetch, url: string): Promise<Buffer> {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** The `package/package.json` of an npm tarball (a gzipped tar), or null. */
export function packedManifest(tarball: Buffer): Manifest | null {
  const tar = gunzipSync(tarball);
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (start: number, length: number) => {
      const bytes = header.subarray(start, start + length);
      const end = bytes.indexOf(0);
      return bytes.subarray(0, end === -1 ? length : end).toString("latin1");
    };
    const prefix = field(345, 155);
    const name = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    const size = Number.parseInt(field(124, 12).trim() || "0", 8);
    offset += 512;
    if (/^[^/]+\/package\.json$/.test(name) && /^[0\0]?$/.test(field(156, 1))) {
      return JSON.parse(tar.subarray(offset, offset + size).toString("utf8"));
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return null;
}

const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall"];

/**
 * What decides an install, written the way npm's registry writes it: npm
 * copies the optional dependencies into the dependencies, and drops the `./`
 * of a binary's path.
 */
function installShape(manifest: Manifest, name: string) {
  const sorted = (record: Record<string, string> = {}) =>
    Object.fromEntries(
      Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1))
    );
  const bin =
    typeof manifest.bin === "string"
      ? { [name.replace(/^@[^/]+\//, "")]: manifest.bin }
      : (manifest.bin ?? {});
  return {
    dependencies: sorted({
      ...manifest.dependencies,
      ...manifest.optionalDependencies,
    }),
    optionalDependencies: sorted(manifest.optionalDependencies),
    peerDependencies: sorted(manifest.peerDependencies),
    bin: sorted(
      Object.fromEntries(
        Object.entries(bin).map(([key, file]) => [
          key,
          file.replace(/^\.\//, ""),
        ])
      )
    ),
    os: manifest.os ?? [],
    cpu: manifest.cpu ?? [],
    libc: manifest.libc ?? [],
    bundleDependencies: manifest.bundleDependencies ?? [],
    installScripts: INSTALL_SCRIPTS.map(
      (script) => manifest.scripts?.[script] ?? null
    ),
  };
}

/**
 * The fields where the registry's manifest, which pnpm installs from, says
 * something the tarball's package.json does not: npm does not bind the two.
 */
function manifestDrift(
  registry: Manifest,
  packed: Manifest,
  name: string
): string[] {
  const served = installShape(registry, name);
  const shipped = installShape(packed, name);
  const drift = (Object.keys(served) as (keyof typeof served)[]).filter(
    (field) => JSON.stringify(served[field]) !== JSON.stringify(shipped[field])
  );
  return registry.hasInstallScript &&
    !drift.includes("installScripts") &&
    shipped.installScripts.every((script) => script === null)
    ? [...drift, "installScripts"]
    : drift;
}

interface Checked extends Outcome {
  /** The tarball's own package.json, once its tarball is the release's. */
  packed: Manifest | null;
}

async function checkPackage(
  fetchImpl: Fetch,
  source: ReleaseSource,
  digests: Map<string, string>,
  name: string,
  version: string,
  served?: Manifest
): Promise<Checked> {
  const file = source.asset(name);
  const expected = digests.get(file);
  if (!expected) {
    return { name, problem: `${file} missing from the release`, packed: null };
  }
  const registry = served ?? (await manifest(fetchImpl, name, version));
  const servedUrl = registry.dist?.tarball;
  if (!servedUrl) return { name, problem: "no tarball on npm", packed: null };
  // The manifest names the tarball's URL, and nothing binds it to the
  // registry: the file is fetched from the registry's own path for it, and a
  // manifest naming another one is a problem in itself.
  const url = tarballUrl(name, version);
  if (servedUrl !== url) {
    return {
      name,
      problem: `npm points its tarball elsewhere than ${url}: ${servedUrl}`,
      packed: null,
    };
  }
  const tarball = await download(fetchImpl, url);
  const actual = createHash("sha256").update(tarball).digest("hex");
  if (actual !== expected) {
    return {
      name,
      problem: `npm serves sha256 ${actual}, the release ${file} ${expected}`,
      packed: null,
    };
  }
  const packed = packedManifest(tarball);
  if (!packed)
    return { name, problem: "no package.json in its tarball", packed };
  const drift = manifestDrift(registry, packed, name);
  return {
    name,
    problem: drift.length
      ? `npm's manifest differs from the tarball's package.json: ${drift.join(", ")}`
      : null,
    packed,
  };
}

// A plain version: it goes into the registry's and GitHub's URLs.
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/**
 * Each tarball of `name@version` against its release file, and what npm says
 * they install against their own package.json. The platform packages are
 * those the verified tarball lists, never those the registry adds.
 */
export async function checkRelease(
  name: string,
  version: string,
  fetchImpl: Fetch = fetch,
  token = process.env["GITHUB_TOKEN"]
): Promise<Outcome[]> {
  const source = SOURCES[name];
  if (!source) throw new Error(`${name}: no GitHub release source known`);
  if (!VERSION.test(version)) throw new Error(`${version}: not a version`);
  const [served, digests] = await Promise.all([
    manifest(fetchImpl, name, version),
    releaseDigests(fetchImpl, source, version, token),
  ]);
  const main = await checkPackage(
    fetchImpl,
    source,
    digests,
    name,
    version,
    served
  );
  const outcome = ({ name: checked, problem }: Outcome): Outcome => ({
    name: checked,
    problem,
  });
  if (!main.packed || main.problem) return [outcome(main)];
  const { dependencies } = installShape(main.packed, name);
  return [
    outcome(main),
    ...(await Promise.all(
      Object.entries(dependencies).map(async ([dependency, wanted]) => {
        if (!source.platforms.test(dependency)) {
          return {
            name: dependency,
            problem: "not a platform package of the release",
          };
        }
        if (wanted !== version) {
          return { name: dependency, problem: `at ${wanted}, not ${version}` };
        }
        return outcome(
          await checkPackage(fetchImpl, source, digests, dependency, version)
        );
      })
    )),
  ];
}

/**
 * `text` on one line: a name or a URL from the registry or the command line
 * could start a line with `::`, which GitHub Actions reads as a command.
 */
function oneLine(text: string): string {
  return Array.from(text, (char) =>
    char < " " || char === "\u007f" ? "?" : char
  ).join("");
}

export async function main(
  args: string[],
  fetchImpl: Fetch = fetch
): Promise<number> {
  const [name, version] = args;
  if (!name || !version || args.length > 2) {
    console.error(
      "usage: node scripts/check-npm-release.ts <package> <version>"
    );
    return 2;
  }
  let outcomes: Outcome[];
  try {
    outcomes = await checkRelease(name, version, fetchImpl);
  } catch (error) {
    console.error(
      oneLine(error instanceof Error ? error.message : String(error))
    );
    return 1;
  }
  for (const { name: checked, problem } of outcomes) {
    console.log(oneLine(problem ? `✗ ${checked}: ${problem}` : `✓ ${checked}`));
  }
  const failed = outcomes.filter(({ problem }) => problem).length;
  console.log(
    failed
      ? `${failed} of ${outcomes.length} tarballs do not match the GitHub release: do not merge.`
      : `All ${outcomes.length} tarballs match the GitHub release.`
  );
  return failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
