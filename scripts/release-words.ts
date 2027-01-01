// Writes the words of the release code names (release.ts) from Lexique 3.
//
//   node scripts/release-words.ts <Lexique383.tsv>
//
// Lexique 3.83 (New, Pallier et al.) is downloaded by hand from
// http://www.lexique.org/databases/Lexique383/Lexique383.tsv. Its licence,
// CC BY-SA 4.0, carries over to the files written, which say so.
//
// Kept: the words books use from about 1 to 15 times a million (so neither
// « chose » nor « diachorèse »), in one word of lower-case letters:
//   - nouns in the singular with one gender, that are not adjectives too;
//   - adjectives whose feminine Lexique knows, the name agreeing with its noun;
// and none of release-names/excluded.txt.
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export interface Words {
  /** A noun and its gender. */
  nouns: [string, "m" | "f"][];
  /** An adjective in the masculine and the feminine. */
  adjectives: [string, string][];
}

const NOUN_FREQUENCY = [2, 15];
const ADJECTIVE_FREQUENCY = [1, 15];
const WORD = /^\p{Ll}+$/u;

function within(value: number, [low, high]: number[]): boolean {
  return value >= (low ?? 0) && value <= (high ?? Infinity);
}

/** The words of the code names in Lexique's tab-separated table. */
export function extractWords(lexique: string, excluded: Set<string>): Words {
  const [header = "", ...rows] = lexique.split("\n");
  const column = new Map(
    header.split("\t").map((name, index) => [name, index])
  );
  const field = (cells: string[], name: string) =>
    cells[column.get(name) ?? -1] ?? "";
  const nounGenders = new Map<string, Set<string>>();
  const adjectiveForms = new Set<string>();
  const feminine = new Map<string, string>();
  const adjectives = new Set<string>();
  for (const row of rows) {
    const cells = row.split("\t");
    const [word, lemma, category] = ["ortho", "lemme", "cgram"].map((name) =>
      field(cells, name)
    ) as [string, string, string];
    const gender = field(cells, "genre");
    const number = field(cells, "nombre");
    const frequency = Number(field(cells, "freqlemlivres"));
    if (category === "ADJ") {
      adjectiveForms.add(word).add(lemma);
      // Lexique leaves the gender empty for a form both genders share
      // (magique), and the number for one both numbers share (fougueux).
      if (gender === "f" && number !== "p") feminine.set(lemma, word);
      if (gender === "" && number !== "p" && word === lemma) {
        feminine.set(lemma, feminine.get(lemma) ?? word);
      }
      if (
        word === lemma &&
        gender !== "f" &&
        number !== "p" &&
        within(frequency, ADJECTIVE_FREQUENCY)
      ) {
        adjectives.add(word);
      }
    } else if (
      category === "NOM" &&
      word === lemma &&
      (gender === "m" || gender === "f") &&
      number !== "p" &&
      within(frequency, NOUN_FREQUENCY)
    ) {
      nounGenders.set(word, (nounGenders.get(word) ?? new Set()).add(gender));
    }
  }
  const kept = (word: string) => WORD.test(word) && !excluded.has(word);
  return {
    nouns: [...nounGenders]
      .filter(([noun, genders]) => genders.size === 1 && kept(noun))
      .filter(([noun]) => !adjectiveForms.has(noun))
      .map(
        ([noun, genders]) =>
          [noun, [...genders][0] as "m" | "f"] as [string, "m" | "f"]
      )
      .sort(([a], [b]) => a.localeCompare(b, "fr")),
    adjectives: [...adjectives]
      .filter((adjective) => kept(adjective) && feminine.has(adjective))
      .map(
        (adjective) =>
          [adjective, feminine.get(adjective) ?? ""] as [string, string]
      )
      .filter(([, form]) => kept(form))
      .sort(([a], [b]) => a.localeCompare(b, "fr")),
  };
}

const LICENCE = [
  "# Written by scripts/release-words.ts from Lexique 3.83 (New, Pallier et al.,",
  "# http://www.lexique.org), under CC BY-SA 4.0: so is this file.",
];

export function main(args: string[]): number {
  const [lexique] = args;
  if (!lexique || args.length !== 1) {
    console.error("usage: node scripts/release-words.ts <Lexique383.tsv>");
    return 2;
  }
  const directory = new URL("release-names/", import.meta.url);
  const excluded = new Set(
    fs
      .readFileSync(new URL("excluded.txt", directory), "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
  );
  const words = extractWords(fs.readFileSync(lexique, "utf8"), excluded);
  const write = (file: string, rows: string[][]) =>
    fs.writeFileSync(
      new URL(file, directory),
      [...LICENCE, ...rows.map((row) => row.join("\t"))].join("\n") + "\n"
    );
  write("nouns.tsv", words.nouns);
  write("adjectives.tsv", words.adjectives);
  console.log(
    `${words.nouns.length} nouns, ${words.adjectives.length} adjectives`
  );
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
