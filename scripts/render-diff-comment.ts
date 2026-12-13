// Turns the report of `render-preview --all --report` into the body of a pull
// request comment: the images that differ from the base branch, how much, and
// a link to the run whose `render-diff` artifact holds them, before and after.
// The comment carries no image: a token of GitHub Actions cannot attach one,
// and images pushed to the repository would stay in its storage.
//
//   node scripts/render-diff-comment.ts <report.json> <body.md> --run <url> [--all]
//
// Only the images that differ are listed, the identical ones only counted;
// --all lists them too, to check the comment itself. Exit 0, 2 on a usage
// error.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MARKER = "<!-- render-preview -->";

export interface ReportedPair {
  preview: string;
  name: string;
  /** Null for an image the base cannot draw. */
  before: string | null;
  after: string;
  pixels: number | null;
}

/** A preview file and entry, as a reader names them: `birthday-card › single`. */
function title({ preview, name }: ReportedPair): string {
  return `${path.basename(preview, ".preview.ts")} › ${name}`;
}

/** The plural ending of a word counted n times. */
function plural(n: number, ending = "s"): string {
  return n > 1 ? ending : "";
}

function difference({ before, pixels }: ReportedPair): string {
  if (before === null) return "nouvelle";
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
    return `Les ${total} images des prévisualisations sont identiques au pixel près.`;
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
  ];
}

export function commentBody(
  pairs: ReportedPair[],
  { all = false, run }: { all?: boolean; run: string }
): string {
  const added = pairs.filter((pair) => pair.before === null);
  const changed = pairs.filter(
    (pair) => pair.before !== null && pair.pixels !== 0
  );
  const identical = pairs.filter(
    (pair) => pair.before !== null && pair.pixels === 0
  );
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

const USAGE =
  "usage: node scripts/render-diff-comment.ts <report.json> <body.md> --run <url> [--all]";

export function main(args: string[]): number {
  const all = args.includes("--all");
  const rest = args.filter((arg) => arg !== "--all");
  const at = rest.indexOf("--run");
  const run = at === -1 ? undefined : rest[at + 1];
  const [report, body, ...extra] = at === -1 ? rest : rest.toSpliced(at, 2);
  if (!report || !body || !run || extra.length > 0) {
    console.error(USAGE);
    return 2;
  }
  const { pairs } = JSON.parse(fs.readFileSync(report, "utf8")) as {
    pairs: ReportedPair[];
  };
  fs.writeFileSync(body, commentBody(pairs, { all, run }));
  return 0;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exit(main(process.argv.slice(2)));
}
