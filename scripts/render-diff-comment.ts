// Turns the report of `render-preview --all --report` into the body of a pull
// request comment: the images that differ from the base branch, how much, and
// a link to the run whose `render-diff` artifact holds them, before and after.
// A token of GitHub Actions cannot attach an image to a comment, and images
// pushed to the repository would stay in its storage: the job that posts the
// comment shows them through Argos instead, in place of IMAGES_MARKER.
//
//   node scripts/render-diff-comment.ts <report.json> <body.md> --run <url> [--upload <dir>] [--all]
//
// Only the images that differ are listed, the identical ones only counted;
// --all lists them too, to check the comment itself. --upload copies the
// images that differ into <dir>, each pair under a name of its own, with
// names.json mapping each name to the image's title. Exit 0, 2 on a usage
// error.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MARKER = "<!-- render-preview -->";
/** Where the job that posts the comment puts the images, or nothing. */
export const IMAGES_MARKER = "<!-- render-preview:images -->";
/** Pairs shown as images: each costs two of Argos's monthly allowance. */
export const MAX_UPLOADED = 40;
/** render-preview's WEBP_SIZE_TOLERANCE, in percent: the reader's wording. */
const TOLERANCE = 10;

export interface ReportedPair {
  preview: string;
  name: string;
  /** Null for an image the base cannot draw. */
  before: string | null;
  after: string;
  /** PNG pixels that differ; null when the sizes do, or for a WebP. */
  pixels: number | null;
  /** For a WebP: same structure or not, and the file size change (0.05 for +5 %). */
  webp?: { structure: boolean; size: number };
  /** When the entry was drawn in another format than before. */
  formats?: { before: "png" | "webp"; after: "png" | "webp" };
  same: boolean;
}

/** A preview file and entry, as a reader names them: `birthday-card › single`. */
function title({ preview, name }: ReportedPair): string {
  return `${path.basename(preview, ".preview.ts")} › ${name}`;
}

/** The plural ending of a word counted n times. */
function plural(n: number, ending = "s"): string {
  return n > 1 ? ending : "";
}

/** A file size change as a reader reads it: `+4 %`, `−12 %`. */
function percent(size: number): string {
  const rounded = Math.round(size * 100);
  if (rounded === 0) return "±0 %";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)} %`;
}

const FORMAT_NAMES = { png: "PNG", webp: "WebP" } as const;

function difference({
  before,
  pixels,
  webp,
  formats,
  same,
}: ReportedPair): string {
  if (before === null) return "nouvelle";
  if (formats) {
    return `format ${FORMAT_NAMES[formats.before]} → ${FORMAT_NAMES[formats.after]}`;
  }
  if (webp) {
    if (!webp.structure) return "animation différente";
    return same
      ? `identique (WebP, poids ${percent(webp.size)})`
      : `poids ${percent(webp.size)}`;
  }
  if (pixels === null) return "taille différente";
  if (pixels === 0) return "identique";
  const count = pixels.toLocaleString("fr-FR");
  return `${count} pixel${plural(pixels)} différent${plural(pixels)}`;
}

/** Markdown leaves a table cell at a pipe: a name must not carry one in. */
function cell(text: string): string {
  return text.replaceAll("|", String.raw`\|`).replaceAll("\n", " ");
}

function summary(changed: number, added: number, total: number): string {
  if (changed === 0 && added === 0) {
    return `Les ${total} images des prévisualisations sont identiques.`;
  }
  const isNew = added > 1 ? "sont nouvelles" : "est nouvelle";
  if (changed === 0) {
    return `${added} image${plural(added)} sur ${total} ${isNew}, absente${plural(added)} de la branche de base.`;
  }
  const differs = `${changed} image${plural(changed)} sur ${total} diffère${plural(changed, "nt")} de la branche de base`;
  return added === 0 ? `${differs}.` : `${differs}, ${added} y ${isNew}.`;
}

/** The images listed, then where to see them. */
function tableLines(shown: ReportedPair[], run: string): string[] {
  if (shown.length === 0) return [];
  return [
    "",
    "| Image | Écart |",
    "| --- | --- |",
    ...shown.map(
      (pair) => `| ${cell(title(pair))} | ${cell(difference(pair))} |`
    ),
    "",
    `Les images avant / après sont dans l'artefact \`render-diff\` du [run](${run}), rangées par fichier de prévisualisation.`,
    `Un PNG est identique au pixel près ; un WebP animé, compressé avec perte, l'est à structure égale (images, durées, boucle) et à ±${TOLERANCE} % de poids.`,
  ];
}

export function commentBody(
  pairs: ReportedPair[],
  { all = false, run }: { all?: boolean; run: string }
): string {
  const added = pairs.filter((pair) => pair.before === null);
  const changed = pairs.filter((pair) => pair.before !== null && !pair.same);
  const identical = pairs.filter((pair) => pair.before !== null && pair.same);
  // The differences first, the largest first: a size change moves every pixel.
  const shown = [
    ...changed.toSorted(
      (a, b) => (b.pixels ?? Infinity) - (a.pixels ?? Infinity)
    ),
    ...added,
    ...(all ? identical : []),
  ];
  const lines = [
    MARKER,
    "## Rendus avant / après",
    "",
    summary(changed.length, added.length, pairs.length),
    ...tableLines(shown, run),
    ...(shown.length > 0 ? ["", IMAGES_MARKER] : []),
  ];
  const differing = changed.length + added.length;
  if (!all && identical.length > 0 && differing > 0) {
    lines.push(
      "",
      `<details><summary>${identical.length} identique${plural(identical.length)}</summary>`,
      "",
      ...identical.map((pair) => `- ${cell(title(pair))}`),
      "",
      "</details>"
    );
  }
  return `${lines.join("\n")}\n`;
}

/** The pairs worth showing as images: those that differ, largest change first. */
export function uploadedPairs(pairs: ReportedPair[]): ReportedPair[] {
  const changed = pairs
    .filter((pair) => pair.before !== null && !pair.same)
    .toSorted((a, b) => (b.pixels ?? Infinity) - (a.pixels ?? Infinity));
  const added = pairs.filter((pair) => pair.before === null);
  return [...changed, ...added].slice(0, MAX_UPLOADED);
}

/**
 * A pair's name on Argos, unique across preview files (two may name an entry
 * alike) and made of the characters a file name keeps everywhere:
 * `modules.chess.rendering.board--initial`.
 */
export function uploadName({ preview, name }: ReportedPair): string {
  const file = preview
    .replace(/^src\//, "")
    .replace(/\.preview\.ts$/, "")
    .replaceAll("/", ".");
  return `${file}--${name}`.replaceAll(/[^A-Za-z0-9._-]/g, "_");
}

/** Copies the pairs to show into dir, and maps their names to titles. */
export function stageUploads(pairs: ReportedPair[], dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
  const titles: Record<string, string> = {};
  for (const pair of uploadedPairs(pairs)) {
    const name = uploadName(pair);
    titles[name] = title(pair);
    // The format each side was drawn in: a WebP stays one.
    if (pair.before !== null) {
      const format = path.extname(pair.before);
      fs.copyFileSync(pair.before, path.join(dir, `${name}-before${format}`));
    }
    const format = path.extname(pair.after);
    fs.copyFileSync(pair.after, path.join(dir, `${name}-after${format}`));
  }
  fs.writeFileSync(path.join(dir, "names.json"), JSON.stringify(titles));
}

const USAGE =
  "usage: node scripts/render-diff-comment.ts <report.json> <body.md> --run <url> [--upload <dir>] [--all]";

/** The value of an option, and the arguments without it. */
function takeOption(
  args: string[],
  option: string
): { value: string | undefined; rest: string[] } | null {
  const at = args.indexOf(option);
  if (at === -1) return { value: undefined, rest: args };
  const value = args[at + 1];
  if (value === undefined || value.startsWith("--")) return null;
  return { value, rest: args.toSpliced(at, 2) };
}

export function main(args: string[]): number {
  const all = args.includes("--all");
  const run = takeOption(
    args.filter((arg) => arg !== "--all"),
    "--run"
  );
  const upload = run && takeOption(run.rest, "--upload");
  const [report, body, ...extra] = upload?.rest ?? [];
  if (!run?.value || !upload || !report || !body || extra.length > 0) {
    console.error(USAGE);
    return 2;
  }
  const { pairs } = JSON.parse(fs.readFileSync(report, "utf8")) as {
    pairs: ReportedPair[];
  };
  fs.writeFileSync(body, commentBody(pairs, { all, run: run.value }));
  if (upload.value !== undefined) {
    stageUploads(pairs, upload.value);
  }
  return 0;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exit(main(process.argv.slice(2)));
}
