// Renders the images a preview file describes, on the working tree and, with
// --before, on another commit, so a change to an image can be shown side by side.
//
//   pnpm render-preview <file.preview.ts> [--before <ref>] [--out <dir>] [--only <name>]
//   pnpm render-preview --all [--before <ref> [--install]] [--out <dir>] [--report <file.json>]
//   pnpm render-preview --clean <worktree path>
//
// A preview file exports a record of named renderers, each returning a PNG, or
// a WebP for an animation:
//
//   export default { report: () => renderReportCard(data, labels) } satisfies Previews;
//
// (`Previews` comes from `#lib/images/preview.js`.)
//
// The "before" images come from a temporary worktree of <ref>, into which the
// current preview file (and #lib/images/preview) is copied: the same data is drawn by
// the old code, so the pair differs only by the change. Fields the old code
// does not know are ignored; a field it needs and the data lacks shows up as
// "undefined" or "NaN" in the image, so an entry drawing either fails (a
// narrow column can shorten it past recognition; real data containing such a
// word must be renamed).
//
// --all draws every preview file of the repository, each into its own folder
// of <out> named after its path. --install gives the "before" worktree its own
// dependencies, installed from its lockfile, instead of a link to the current
// ones: the pair then differs by the dependencies, which is how an update of
// sharp or @napi-rs/canvas is judged. --report writes every pair to a JSON
// file: preview file, name, both images, and how many pixels differ.
//
// A PNG pair is the same when every pixel is. A WebP pair, lossy, is the same
// when its structure is (canvas, loop, frames and their duration: see
// webp-structure.ts) and its file size within WEBP_SIZE_TOLERANCE: decoding it
// would take sharp, whose updates this judges.
//
// Output: the path of each image written, then `identical: <name>` for each
// pair that is the same, `differs: <name> (<n> pixels)` for the others,
// `(size)` when the sizes differ, `(structure)` or `(file size +n %)` for a
// WebP, and with --all `new: <name>` for an
// entry the base cannot draw; on stderr, `worktree: <path>` for the temporary
// worktree, which `--clean <path>` removes if a stopped run left it (and
// refuses any other folder). Relative arguments are resolved against the
// directory pnpm was called from; printed paths are absolute. Exit 0 when
// every entry drew on every side asked (with --all, on the "after" side), 1
// when one failed or nothing was drawn, 2 on a usage error.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createCanvas } from "@napi-rs/canvas";

type Previews = Record<string, () => Promise<Buffer>>;

export interface Options {
  /** Empty with --all. */
  file: string;
  before: string | null;
  out: string;
  only: string | null;
  all: boolean;
  install: boolean;
  report: string | null;
}

const USAGE =
  "usage: pnpm render-preview <file.preview.ts> | --all [--before <ref> [--install]] [--out <dir>] [--only <name>] [--report <file.json>]";

export function parseArgs(args: string[]): Options {
  const options: Options = {
    file: "",
    before: null,
    out: path.join(os.tmpdir(), "render-preview"),
    only: null,
    all: false,
    install: false,
    report: null,
  };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (
      arg === "--before" ||
      arg === "--out" ||
      arg === "--only" ||
      arg === "--report"
    ) {
      const value = args[++index];
      if (!value || value.startsWith("--")) {
        throw new Error(`${arg} needs a value\n${USAGE}`);
      }
      options[arg.slice(2) as "before" | "out" | "only" | "report"] = value;
    } else if (arg === "--all" || arg === "--install") {
      options[arg.slice(2) as "all" | "install"] = true;
    } else if (arg.startsWith("--")) {
      throw new Error(`unknown option ${arg}\n${USAGE}`);
    } else if (options.file) {
      throw new Error(`one preview file at a time\n${USAGE}`);
    } else {
      options.file = arg;
    }
  }
  return checked(options);
}

/** The combinations parseArgs refuses once every argument is read. */
function checked(options: Options): Options {
  if (options.install && options.before === null) {
    throw new Error(`--install needs --before\n${USAGE}`);
  }
  if (options.all) {
    if (options.file) {
      throw new Error(`--all or a preview file, not both\n${USAGE}`);
    }
    return options;
  }
  if (!options.file) {
    throw new Error(USAGE);
  }
  if (!options.file.endsWith(".preview.ts")) {
    throw new Error(`${options.file} is not a .preview.ts file`);
  }
  return options;
}

export type Format = "png" | "webp";

export function outputName(
  name: string,
  side: "before" | "after",
  format: Format = "png"
): string {
  return `${name.replace(/[^\w-]+/g, "-")}-${side}.${format}`;
}

/** The format of an image a renderer returned, from its first bytes. */
export function formatOf(image: Buffer): Format {
  if (image.subarray(0, 8).equals(PNG_SIGNATURE)) return "png";
  if (
    image.toString("latin1", 0, 4) === "RIFF" &&
    image.toString("latin1", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  throw new Error("returns neither a PNG nor a WebP");
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** An image written for side: `<name>-<side>.png` or `.webp`. */
function imageOf(file: string, side: "before" | "after"): boolean {
  return file.endsWith(`-${side}.png`) || file.endsWith(`-${side}.webp`);
}

const suspicious: string[] = [];

/** Records the drawn texts that betray a missing field. */
function watchDrawnText(): void {
  const prototype = Object.getPrototypeOf(
    createCanvas(1, 1).getContext("2d")
  ) as Record<
    "fillText" | "strokeText",
    (text: string, ...rest: number[]) => void
  >;
  for (const method of ["fillText", "strokeText"] as const) {
    const draw = prototype[method];
    prototype[method] = function (this: unknown, text, ...rest) {
      if (/\bundefined\b|\bNaN\b|\[object Object\]/.test(String(text))) {
        suspicious.push(String(text));
      }
      return draw.call(this, text, ...rest);
    };
  }
}

/**
 * Child mode: renders the previews of `file` into `out`, run inside the tree to
 * draw with. It writes to the streams directly: the bot's logger takes
 * console.log and console.error over once imported, and loses what it has not
 * flushed when the process exits.
 */
async function renderAll(
  file: string,
  out: string,
  side: "before" | "after",
  only: string | null
): Promise<boolean> {
  const previews = (await import(pathToFileURL(file).href)) as {
    default: Previews;
  };
  watchDrawnText();
  const names = Object.keys(previews.default).filter(
    (name) => only === null || name === only
  );
  if (names.length === 0) {
    process.stderr.write(
      only ? `no preview named ${only} in ${file}\n` : `no preview in ${file}\n`
    );
    return false;
  }
  fs.mkdirSync(out, { recursive: true });
  let ok = true;
  for (const name of names) {
    // An image left by an earlier run, in either format, must not pass for
    // this one's.
    for (const format of ["png", "webp"] as const) {
      fs.rmSync(path.join(out, outputName(name, side, format)), {
        force: true,
      });
    }
    try {
      suspicious.length = 0;
      const image = await previews.default[name]!();
      if (suspicious.length > 0) {
        throw new Error(
          `draws ${JSON.stringify(suspicious[0])}: the data lacks a field this code needs`
        );
      }
      const target = path.join(out, outputName(name, side, formatOf(image)));
      fs.writeFileSync(target, image);
      process.stdout.write(`${target}\n`);
    } catch (err) {
      ok = false;
      process.stderr.write(
        `${side}: ${name} failed: ${(err as Error).message}\n`
      );
    }
  }
  return ok;
}

function render(
  root: string,
  script: string,
  file: string,
  options: Options,
  side: "before" | "after"
): Drawn {
  const args = [
    "--conditions=development",
    "--import",
    "tsx",
    script,
    "--render",
    file,
    options.out,
    side,
    ...(options.only ? [options.only] : []),
  ];
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    stdio: ["ignore", "pipe", "inherit"],
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: "development" },
  });
  if (result.error) {
    throw result.error;
  }
  // The child prints the path of each image it wrote. A child that exits 0
  // without printing any (one that never reached main, say) has drawn nothing.
  const written = result.stdout
    .split(/\r?\n/)
    .filter((line) => imageOf(line, side));
  for (const target of written) {
    console.log(target);
  }
  if (result.status === 0 && written.length === 0) {
    console.error(`${side}: nothing was drawn`);
  }
  // What did draw still counts when another entry failed: its pair can be
  // compared.
  return {
    written,
    ok: result.status === 0 && written.length > 0,
    stopped: result.signal === "SIGINT" || result.signal === "SIGTERM",
  };
}

interface Drawn {
  written: string[];
  ok: boolean;
  /** Ctrl-C reached the child: the files left are not drawn. */
  stopped?: boolean;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

/**
 * Gives the old tree the #lib files the copied files import, which a commit
 * from before #lib was grouped by theme names otherwise. When the old commit
 * has the helper at the root of src/lib, a re-export at the new path keeps
 * drawing with the old code, which is the point of the "before" side; when it
 * has none, the current file is copied, and its own imports followed.
 */
function provideLibImports(root: string, tree: string, files: string[]): void {
  const queue = [...files];
  const seen = new Set(queue);
  while (queue.length > 0) {
    const text = fs.readFileSync(path.join(tree, queue.shift()!), "utf8");
    for (const [, spec] of text.matchAll(/["']#lib\/([\w/-]+)\.js["']/g)) {
      const file = path.join("src", "lib", `${spec}.ts`);
      if (seen.has(file) || fs.existsSync(path.join(tree, file))) continue;
      seen.add(file);
      fs.mkdirSync(path.dirname(path.join(tree, file)), { recursive: true });
      const flat = path.join("src", "lib", `${path.basename(spec!)}.ts`);
      if (spec!.includes("/") && fs.existsSync(path.join(tree, flat))) {
        const name = path.basename(spec!);
        const hasDefault = /^export default\b/m.test(
          fs.readFileSync(path.join(tree, flat), "utf8")
        );
        fs.writeFileSync(
          path.join(tree, file),
          `export * from "#lib/${name}.js";\n` +
            (hasDefault ? `export { default } from "#lib/${name}.js";\n` : "")
        );
      } else if (fs.existsSync(path.join(root, file))) {
        fs.copyFileSync(path.join(root, file), path.join(tree, file));
        queue.push(file);
      }
    }
  }
}

/**
 * Draws the "before" side of each file in one temporary worktree of
 * options.before: the same preview files, drawn by the old code, or with
 * --install by the old dependencies.
 */
function renderBefore(
  root: string,
  files: string[],
  options: Options,
  outOf: (file: string) => string
): Drawn[] {
  const ref = git(root, "rev-parse", "--verify", `${options.before}^{commit}`);
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), "render-preview-"));
  // Named, so that a run stopped before its cleanup knows which leftover is
  // its own: other sessions may be drawing in theirs.
  console.error(`worktree: ${tree}`);
  // Ctrl-C reaches the child too, which stops; the cleanup below must still
  // run, or the temporary worktree outlives the run.
  const ignore = () => {};
  process.on("SIGINT", ignore).on("SIGTERM", ignore);
  try {
    git(root, "worktree", "add", "--detach", "--quiet", tree, ref);
    // The old tree has neither the dependencies nor, maybe, this script or the
    // preview file: link the former, copy the latter. A junction is what
    // Windows lets anyone create for a directory; elsewhere it is a symlink.
    // With --install, it installs its own dependencies instead, from its own
    // lockfile, scripts off as everywhere else.
    const shared = options.install
      ? ["src/generated"]
      : ["node_modules", "src/generated"];
    for (const link of shared) {
      if (fs.existsSync(path.join(root, link))) {
        fs.rmSync(path.join(tree, link), { recursive: true, force: true });
        fs.symlinkSync(
          path.join(root, link),
          path.join(tree, link),
          "junction"
        );
      }
    }
    if (options.install) {
      installDependencies(tree);
    }
    // The preview files, and the helpers they import, which older commits lack.
    const helper = path.join("src", "lib", "images", "preview.ts");
    const relatives = files.map((file) => path.relative(root, file));
    for (const file of [...relatives, helper]) {
      fs.mkdirSync(path.dirname(path.join(tree, file)), { recursive: true });
      fs.copyFileSync(path.join(root, file), path.join(tree, file));
    }
    provideLibImports(root, tree, [...relatives, helper]);
    const script = path.join(tree, "scripts", "render-preview.ts");
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.copyFileSync(fileURLToPath(import.meta.url), script);
    // In sequence, like the "after" side: their outputs would mix otherwise.
    // The signal handler above cannot run while spawnSync blocks: a child
    // stopped by Ctrl-C is what ends the loop.
    const drawn: Drawn[] = [];
    for (const [index, relative] of relatives.entries()) {
      const result = render(
        tree,
        script,
        path.join(tree, relative),
        { ...options, out: outOf(files[index]!) },
        "before"
      );
      if (result.stopped) {
        throw new Error("stopped");
      }
      drawn.push(result);
    }
    return drawn;
  } finally {
    removeTree(root, tree);
    process.off("SIGINT", ignore).off("SIGTERM", ignore);
  }
}

/** The worktree's own dependencies, from its lockfile, as CI installs them. */
export function installDependencies(
  tree: string,
  run: typeof spawnSync = spawnSync
): void {
  const result = run(
    "pnpm",
    ["install", "--frozen-lockfile", "--ignore-scripts", "--prefer-offline"],
    { cwd: tree, stdio: ["ignore", "inherit", "inherit"] }
  );
  if (result.error || result.status !== 0) {
    const reason = result.error?.message ?? "exit " + String(result.status);
    throw new Error(`pnpm install failed in ${tree}: ${reason}`);
  }
}

/**
 * Removes a temporary worktree, links first: removing it must never reach
 * through a link into the real node_modules. Also what `--clean` runs on the
 * leftover of a stopped run.
 */
function removeTree(root: string, tree: string): void {
  for (const shared of ["node_modules", path.join("src", "generated")]) {
    const link = path.join(tree, shared);
    try {
      if (fs.lstatSync(link).isSymbolicLink()) {
        fs.unlinkSync(link);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new Error(
          `could not unlink ${link}, so ${tree} was left in place: ${(err as Error).message}`
        );
      }
    }
  }
  if (fs.existsSync(path.join(tree, ".git"))) {
    git(root, "worktree", "remove", "--force", tree);
  } else {
    // Stopped during `git worktree add`: a partial checkout, and maybe an
    // entry git can prune now that its folder is gone. Only when the entry is
    // there: prune drops every worktree whose folder is missing.
    // Looked up first: git lists the real path, found only while it exists.
    const entry = worktreeEntry(root, tree);
    fs.rmSync(tree, { recursive: true, force: true });
    if (entry !== null) {
      git(root, "worktree", "prune");
    }
  }
}

/**
 * A path as the file system stores it, to compare with the ones git prints:
 * git records real paths, with Windows short (8.3) names expanded, which only
 * the native realpath does; Windows paths compare without case.
 */
function canonical(file: string): string {
  const real = fs.realpathSync.native(file);
  return process.platform === "win32" ? real.toLowerCase() : real;
}

/** The `git worktree list --porcelain` block of `tree`, if git lists it. */
function worktreeEntry(root: string, tree: string): string | null {
  const real = fs.existsSync(tree) ? canonical(tree) : tree;
  const block = git(root, "worktree", "list", "--porcelain")
    .split(/\r?\n\r?\n/)
    .find((entry) => {
      const listed = /^worktree (.+)$/m.exec(entry)?.[1];
      return (
        listed !== undefined &&
        (listed === tree ||
          (fs.existsSync(listed) && canonical(listed) === real))
      );
    });
  return block ?? null;
}

function repositoryOf(file: string, given: string): string {
  try {
    return fs.realpathSync(
      execFileSync("git", ["rev-parse", "--show-toplevel"], {
        cwd: path.dirname(file),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim()
    );
  } catch {
    throw new Error(`${given} is outside the repository: no git tree holds it`);
  }
}

// What mkdtemp makes of the prefix: the only folders --clean will remove.
const TEMPORARY = /^render-preview-[A-Za-z0-9]{6}$/;

/**
 * Removes the temporary worktree a stopped run printed, and nothing else: a
 * detached worktree of this repository, directly in the temporary directory,
 * named as this script names them.
 */
function clean(tree: string): number {
  if (!path.isAbsolute(tree)) {
    throw new Error(
      `give the absolute path printed after "worktree:", not ${tree}`
    );
  }
  if (!fs.existsSync(tree)) {
    throw new Error(
      `${tree} does not exist; if git worktree list still names it, git worktree prune drops it, with every other worktree whose folder is missing`
    );
  }
  const real = canonical(tree);
  if (
    path.dirname(real) !== canonical(os.tmpdir()) ||
    !TEMPORARY.test(path.basename(real))
  ) {
    throw new Error(`${tree} is not a render-preview temporary worktree`);
  }
  const root = fs.realpathSync(
    git(process.cwd(), "rev-parse", "--show-toplevel")
  );
  const entry = worktreeEntry(root, real);
  if (entry === null || !/^detached$/m.test(entry)) {
    throw new Error(
      `${tree} is not a detached worktree of ${root}: left in place, check what it holds before deleting it by hand`
    );
  }
  removeTree(root, tree);
  console.log(`removed: ${tree}`);
  return 0;
}

export interface Pair {
  name: string;
  /** Null for an image only the new code drew. */
  before: string | null;
  after: string;
  /** PNG pixels that differ; null when the sizes do, or for a WebP or a new image. */
  pixels: number | null;
  /** For a WebP: whether its structure is the same, and how its file size changed (0.05 for +5 %). */
  webp?: { structure: boolean; size: number };
  /** When the entry was drawn in another format than before: a difference, shown as is. */
  formats?: { before: Format; after: Format };
  /** Whether the pair counts as unchanged: a new image never does. */
  same: boolean;
}

/** How much a WebP's file size may change with the same structure: a lossy encoder's drift. */
export const WEBP_SIZE_TOLERANCE = 0.1;

/**
 * Two WebP images compared without decoding them: their structure, then
 * their file size.
 */
export async function compareWebp(
  a: Buffer,
  b: Buffer
): Promise<{ structure: boolean; size: number; same: boolean }> {
  if (a.equals(b)) {
    return { structure: true, size: 0, same: true };
  }
  // Imported here, like fast-png: the copy of this script in the "before"
  // worktree draws without it.
  const { sameAnimation, webpStructure } = await import("./webp-structure.ts");
  const size = b.length / a.length - 1;
  let structure: boolean;
  try {
    structure = sameAnimation(webpStructure(a), webpStructure(b));
  } catch (err) {
    // A WebP the reader refuses is a difference to show, not a reason to
    // lose every other pair of the report.
    console.error(`unreadable WebP: ${(err as Error).message}`);
    structure = false;
  }
  return {
    structure,
    size,
    same: structure && Math.abs(size) <= WEBP_SIZE_TOLERANCE,
  };
}

/**
 * How many pixels differ between two PNGs, alpha included; null when their
 * sizes differ, which moves every pixel. Equal bytes need no decoding; other
 * bytes may still hold the same pixels, filtered or compressed by another
 * encoder. fast-png decodes them, in JavaScript: neither sharp nor canvas,
 * whose updates this comparison judges, has a say. Chosen over pngjs, which
 * converts to RGBA itself but is no longer maintained: an advisory against it
 * would stay open.
 */
export async function differingPixels(
  a: Buffer,
  b: Buffer
): Promise<number | null> {
  if (a.equals(b)) {
    return 0;
  }
  // Imported here, not at the top: the copy of this script that draws in the
  // "before" worktree may only have the dependencies of an older lockfile.
  const { decode } = await import("fast-png");
  const left = rgba(decode(a, { checkCrc: true }));
  const right = rgba(decode(b, { checkCrc: true }));
  if (left.width !== right.width || left.height !== right.height) {
    return null;
  }
  let count = 0;
  for (let i = 0; i < left.data.length; i += 4) {
    if (
      left.data[i] !== right.data[i] ||
      left.data[i + 1] !== right.data[i + 1] ||
      left.data[i + 2] !== right.data[i + 2] ||
      left.data[i + 3] !== right.data[i + 3]
    ) {
      count++;
    }
  }
  return count;
}

/**
 * Four bytes a pixel, from the 8-bit RGB or RGBA canvas and sharp write; any
 * other form is refused rather than compared wrong.
 */
export function rgba(png: {
  width: number;
  height: number;
  data: ArrayLike<number>;
  depth: number;
  channels: number;
  palette?: unknown;
}): { width: number; height: number; data: Uint8Array } {
  const { width, height, data, depth, channels } = png;
  if (depth !== 8 || png.palette || (channels !== 3 && channels !== 4)) {
    throw new Error(
      `unsupported PNG: ${depth}-bit, ${channels} channel(s)${png.palette ? ", palette" : ""}`
    );
  }
  if (channels === 4) {
    return { width, height, data: Uint8Array.from(data) };
  }
  const out = new Uint8Array(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) {
    out[pixel * 4] = data[pixel * 3]!;
    out[pixel * 4 + 1] = data[pixel * 3 + 1]!;
    out[pixel * 4 + 2] = data[pixel * 3 + 2]!;
    out[pixel * 4 + 3] = 255;
  }
  return { width, height, data: out };
}

/**
 * Each pair among the images written, compared by its pixels; with unpaired,
 * an image the new code drew alone too, as new.
 */
export async function comparePairs(
  written: string[],
  { unpaired = false } = {}
): Promise<Pair[]> {
  // By name, whatever the format: an entry drawn as a PNG before and a WebP
  // after keeps both its images.
  const afters = written.filter((file) => imageOf(file, "after"));
  const pairs = written
    .filter((file) => imageOf(file, "before"))
    .map((before) => ({
      name: nameOf(before),
      before,
      after: afters.find(
        (after) =>
          nameOf(after) === nameOf(before) &&
          path.dirname(after) === path.dirname(before)
      ),
    }))
    .filter(
      (pair): pair is { name: string; before: string; after: string } =>
        pair.after !== undefined
    );
  const compared: Pair[] = await Promise.all(
    pairs.map((pair) => comparePair(pair.name, pair.before, pair.after))
  );
  const added = unpaired
    ? written
        .filter((file) => imageOf(file, "after"))
        .filter((after) => !pairs.some((pair) => pair.after === after))
        .map((after) => ({
          name: nameOf(after),
          before: null,
          after,
          pixels: null,
          same: false,
        }))
    : [];
  return [...compared, ...added];
}

/** An entry's name, from one of its images. */
function nameOf(file: string): string {
  return path.basename(file).replace(/-(before|after)\.(png|webp)$/, "");
}

/** Two images of one entry, compared as their format allows. */
async function comparePair(
  name: string,
  before: string,
  after: string
): Promise<Pair> {
  const [a, b] = [fs.readFileSync(before), fs.readFileSync(after)];
  const formats = { before: formatOf(a), after: formatOf(b) };
  if (formats.before !== formats.after) {
    return { name, before, after, pixels: null, formats, same: false };
  }
  if (formats.before === "webp") {
    const { structure, size, same } = await compareWebp(a, b);
    return {
      name,
      before,
      after,
      pixels: null,
      webp: { structure, size },
      same,
    };
  }
  const pixels = await differingPixels(a, b);
  return { name, before, after, pixels, same: pixels === 0 };
}

/** The preview files git tracks, as absolute paths, in a stable order. */
function previewFiles(root: string): string[] {
  return (
    git(root, "ls-files", "-z", "--", "*.preview.ts")
      .split("\0")
      .filter((file) => file.startsWith("src/"))
      // Code points, not a locale: the order must not depend on the machine.
      .sort((a, b) => (a < b ? -1 : Number(a > b)))
      .map((file) => path.join(root, file))
  );
}

/**
 * The repository and the preview files to draw: every one with --all, else
 * the one given, which must sit in a repository.
 */
export function previewTargets(
  options: Options,
  cwd: string
): { root: string; files: string[] } {
  if (options.all) {
    const root = fs.realpathSync(git(cwd, "rev-parse", "--show-toplevel"));
    return { root, files: previewFiles(root) };
  }
  const given = options.file;
  const absolute = path.resolve(cwd, given);
  if (!fs.existsSync(absolute)) {
    throw new Error(`${given} not found`);
  }
  const file = fs.realpathSync(absolute);
  // The tree the file belongs to, not the one the command was typed in:
  // worktrees can sit inside another checkout.
  const root = repositoryOf(file, given);
  const relative = path.relative(root, file);
  if (
    path.isAbsolute(relative) ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`)
  ) {
    throw new Error(`${given} is outside the repository ${root}`);
  }
  return { root, files: [file] };
}

/** Where a file's images go: one folder a file with --all, as two files may name an entry alike. */
export function outFolder(
  options: Pick<Options, "all" | "out">,
  root: string,
  file: string
): string {
  if (!options.all) {
    return options.out;
  }
  return path.join(
    options.out,
    path.relative(root, file).replace(/\.preview\.ts$/, "")
  );
}

/** Each file's pairs, named after the file, relative to the repository. */
export async function reportedPairs(
  root: string,
  drawn: { file: string; written: string[] }[],
  { unpaired = false } = {}
): Promise<(Pair & { preview: string })[]> {
  const perFile = await Promise.all(
    drawn.map(async ({ file, written }) =>
      (await comparePairs(written, { unpaired })).map((pair) => ({
        preview: path.relative(root, file),
        ...pair,
      }))
    )
  );
  return perFile.flat();
}

/** The line printed for a pair. */
export function pairLine(
  pair: Pair & { preview: string },
  all: boolean
): string {
  const label = all ? `${pair.preview} ${pair.name}` : pair.name;
  if (pair.before === null) {
    return `new: ${label}`;
  }
  if (pair.same) {
    return `identical: ${label}`;
  }
  return `differs: ${label} (${amount(pair)})`;
}

/** How a pair that is not the same differs. */
function amount({ pixels, webp, formats }: Pair): string {
  if (formats) {
    return `format ${formats.before} → ${formats.after}`;
  }
  if (webp) {
    if (!webp.structure) return "structure";
    const percent = Math.round(webp.size * 100);
    return `file size ${percent > 0 ? "+" : ""}${percent} %`;
  }
  return pixels === null ? "size" : `${pixels} pixels`;
}

/**
 * 0 when every side drew. With --all, what the base cannot draw (a new preview
 * file or entry, one that needs code it lacks) is reported as new rather than
 * failing the run: the comparison counts it as a difference, so it still
 * holds an update back, and the table shows it.
 */
export function exitCode(
  after: Pick<Drawn, "ok">[],
  before: Pick<Drawn, "ok">[],
  all: boolean
): 0 | 1 {
  const drewBefore = all || before.every((drawn) => drawn.ok);
  return after.every((drawn) => drawn.ok) && drewBefore ? 0 : 1;
}

export async function main(args: string[]): Promise<number> {
  if (args[0] === "--render") {
    const [, file, out, side, only] = args;
    return (await renderAll(
      file!,
      out!,
      side as "before" | "after",
      only ?? null
    ))
      ? 0
      : 1;
  }
  if (args[0] === "--clean") {
    if (!args[1] || args.length > 2) {
      throw new Error("usage: pnpm render-preview --clean <worktree path>");
    }
    return clean(args[1]);
  }
  const options = parseArgs(args);
  // pnpm runs scripts from the package root; INIT_CWD is where it was called,
  // when it is pnpm running this script (it may be left from an outer one).
  const cwd =
    process.env["npm_lifecycle_event"] === "render-preview"
      ? (process.env["INIT_CWD"] ?? process.cwd())
      : process.cwd();
  options.out = path.resolve(cwd, options.out);
  const { root, files } = previewTargets(options, cwd);
  const outOf = (file: string) => outFolder(options, root, file);
  const script = fileURLToPath(import.meta.url);
  // In sequence: each draws in a child process, whose outputs would mix.
  const after = files.map((file) =>
    render(root, script, file, { ...options, out: outOf(file) }, "after")
  );
  const before =
    options.before === null
      ? files.map(() => ({ written: [], ok: true }))
      : renderBefore(root, files, options, outOf);
  const pairs = await reportedPairs(
    root,
    files.map((file, index) => ({
      file,
      written: [...after[index]!.written, ...before[index]!.written],
    })),
    { unpaired: options.all && options.before !== null }
  );
  for (const pair of pairs) {
    console.log(pairLine(pair, options.all));
  }
  if (options.report !== null) {
    fs.writeFileSync(
      path.resolve(cwd, options.report),
      `${JSON.stringify({ pairs }, null, 2)}\n`
    );
  }
  return exitCode(after, before, options.all);
}

// Real paths: on macOS the temporary worktree sits under a symlinked tmpdir.
const invoked = process.argv[1] && fs.realpathSync(process.argv[1]);
if (invoked === fs.realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error((err as Error).message);
      process.exit(2);
    }
  );
}
