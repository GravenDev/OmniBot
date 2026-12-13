// Finds the existing functions a new one may duplicate, so it gets reused or
// extended rather than written a second time: the functions of src/ whose
// code has the same shape, names left out (a copy renamed throughout, or one
// grown inside a bigger function), or whose name is made of the same
// meaningful words (addDays ↔ addDays, counted ↔ isCounted) or body makes
// mostly the same calls, when the shapes agree too (see similarTo).
//
//   node scripts/duplicates/find-similar.ts <file> [<function>...]   # every top-level function of <file>, or those named
//   node scripts/duplicates/find-similar.ts --since <base>           # the functions a branch adds to src/ since <base>
//   node scripts/duplicates/find-similar.ts --hook                   # Claude Code PostToolUse hook (JSON on stdin)
//
// Only top-level functions are looked at — `function f`, `const f = (…) =>`,
// exported or not — as oxfmt lays them out (see functionsIn). It is a hint,
// not a proof: the same job written another way goes unseen, and two functions
// of the same shape may do different things.
//
// --since is for the contributors who do not run Claude Code: CI lists, in
// the pull request's CI report comment, the functions it adds that look like
// existing ones, without failing it (the similar-functions job of ci.yml). A
// function counts as added when its file did not declare it at the merge base
// of <base> and HEAD; tests are left out.
//
// Command output: per function, "<name>  <file>:<line>" then one indented line
// per candidate, "<name>  <file>:<line>  <why>"; nothing when none. Exit 0, or
// 2 on a usage error.
//
// Hook mode reads the Write or Edit call on stdin. When it declares a function
// in src/ (not a test) that the file did not have and candidates exist, it
// prints {"decision":"block","reason":…}: Claude Code shows the reason to
// Claude after the edit, which then reuses one or says why none fits. A
// function is reported once per session (state in .git/omnibot-find-similar/).
// The edited file's own checkout is searched, a worktree included. The
// command in .claude/settings.json ends in `|| true`: a Node that cannot run
// TypeScript, or a checkout without this script, must not fail every edit.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// `.ts`, not `.js`: node runs this file as is, without the src/ build.
import { renamesIn } from "./copy-check.ts";
import {
  byCodePoint,
  isSourceFile,
  readIfPresent,
  sourceFiles,
} from "./source-files.ts";

export interface FunctionInfo {
  name: string;
  file: string;
  line: number;
  calls: Set<string>;
  /** The shape of its code, names left out: see shapesIn. Absent when unparsed. */
  shape?: Shape;
}

/** How many times each node, with the kinds of its children, occurs. */
export interface Shape {
  features: Map<string, number>;
  /** Nodes counted, types left out. */
  size: number;
}

export interface Candidate {
  fn: FunctionInfo;
  sharedWords: string[];
  sharedCalls: string[];
  /** How alike the shapes are, 0 to 1, when both parsed. */
  shape?: number | undefined;
  score: number;
}

const FUNCTION_DECLARATION =
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/;
const CONST_DECLARATION = /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\b/;
// What follows `=` in a const holding a function: `(…) =>`, `<T>(…) =>`,
// `x =>`, `function`.
const FUNCTION_VALUE =
  /^(?:export\s+)?const\s+[A-Za-z_$][\w$]*\s*(?::(?:=>|[^=])*?)?=(?!>)\s*(?:async\s+)?(?:<[^=]*?>\s*)?(?:function\b|[A-Za-z_$][\w$]*\s*=>|\([\s\S]*?\)\s*(?::[^=]*?)?=>)/;
// Only closes the top-level block: `}`, `};`, `});`.
const CLOSING = /^[})][;,)]*\s*$/;

/**
 * Top-level functions of a source file, with the names their bodies call.
 * The header (up to the line ending in `{`, `=>`, `;` or `}`, outside the
 * parameters) tells a function from another const, and an overload signature
 * from its implementation; the body ends at the line that closes it, or for
 * an arrow returning an expression, at its last `;`.
 */
export function functionsIn(file: string, source: string): FunctionInfo[] {
  const lines = source.split("\n");
  const found: FunctionInfo[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fn = FUNCTION_DECLARATION.exec(line);
    const constant = fn ? null : CONST_DECLARATION.exec(line);
    if (!fn && !constant) continue;
    // The header: up to the line that opens the body or ends the statement,
    // outside the parameter list (`opts: {` inside it opens a type).
    let head = i;
    let depth = 0;
    for (; head < lines.length; head++) {
      // A trailing `// note` does not end the line's code.
      const text = lines[head]!.replace(/\s+\/\/.*$/, "");
      depth += (text.match(/\(/g) ?? []).length;
      depth -= (text.match(/\)/g) ?? []).length;
      if (depth <= 0 && /(\{|=>|;|\})\s*$/.test(text)) break;
      if (head - i >= 200) break;
    }
    head = Math.min(head, lines.length - 1);
    const header = lines.slice(i, head + 1).join("\n");
    // An overload signature has no body: the implementation follows.
    const signatureOnly =
      fn && /;\s*$/.test(lines[head]!.replace(/\s+\/\/.*$/, ""));
    if ((constant && !FUNCTION_VALUE.test(header)) || signatureOnly) {
      i = head;
      continue;
    }
    let end = head;
    const last = lines[head]!.replace(/\s+\/\/.*$/, "");
    if (/\{\s*$/.test(last)) {
      end = head + 1;
      while (end < lines.length && !CLOSING.test(lines[end]!)) end++;
    } else if (/=>\s*$/.test(last)) {
      end = head + 1;
      // The expression ends on the `;` followed by a blank line, the end of
      // the file or the next top-level statement, however deep it indents.
      const ends = (k: number) =>
        /;\s*$/.test(lines[k]!) && !/^\s/.test(lines[k + 1] ?? "");
      while (end < lines.length && !ends(end) && !CLOSING.test(lines[end]!)) {
        end++;
      }
    }
    const name = (fn ?? constant)![1]!;
    found.push({
      name,
      file,
      line: i + 1,
      calls: callsIn(lines.slice(i, end + 1).join("\n"), name),
    });
    i = end;
  }
  if (found.length > 0) {
    const shapes = shapesIn(file, source);
    for (const fn of found) {
      const shape = shapes.get(fn.name);
      if (shape) fn.shape = shape;
    }
  }
  return found;
}

type Node = { type: string; [key: string]: unknown };

type Parse = (file: string, source: string) => { program: unknown };

// oxc-parser is a dependency, unlike the rest of what this script uses: a
// checkout that pulled it without `pnpm install` still runs the hook, on
// names and calls only, rather than failing on the import (which the hook's
// `|| true` would hide).
const parser: Parse | null = await import("oxc-parser").then(
  (oxc) => oxc.parseSync,
  () => null
);

const isNode = (value: unknown): value is Node =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { type?: unknown }).type === "string";

// Nodes that only wrap an expression: a cast, a non-null assertion, brackets.
// The expression stands in for them, so that `x!.y` and `x.y` look alike.
const WRAPPERS = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
  "TSInstantiationExpression",
  "ParenthesizedExpression",
]);

function unwrap(node: Node): Node {
  let current = node;
  while (WRAPPERS.has(current.type) && isNode(current["expression"])) {
    current = current["expression"];
  }
  return current;
}

function childrenOf(node: Node): Node[] {
  const children: Node[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === "type" || key === "start" || key === "end") continue;
    if (Array.isArray(value)) children.push(...value.filter(isNode));
    else if (isNode(value)) children.push(value);
  }
  // Types say what flows through, not what is done with it: left out, so two
  // functions doing the same with other types still match. A cast or an
  // assertion is not a type: the expression it wraps stays.
  return children
    .map(unwrap)
    .filter(
      (child) => !child.type.startsWith("TS") && child.type !== "Decorator"
    );
}

/** A node's kind, names left out: an operator or a literal's kind kept. */
function kindOf(node: Node): string {
  const operator = node["operator"];
  if (typeof operator === "string") return `${node.type}${operator}`;
  if (node.type === "Literal") {
    const value = node["value"];
    if (node["regex"]) return "Literal:regex";
    return `Literal:${value === null ? "null" : typeof value}`;
  }
  return node.type;
}

/**
 * The shape of each top-level function of a file: every node of its code,
 * with the kinds of its children, counted, its names and types left out. Two
 * functions written the same way with other names have the same shape. Keyed
 * by name; a file that does not parse, or no parser, gives none.
 */
export function shapesIn(
  file: string,
  source: string,
  parse: Parse | null = parser
): Map<string, Shape> {
  const shapes = new Map<string, Shape>();
  if (!parse) return shapes;
  let program: Node;
  try {
    program = parse(file, source).program as Node;
  } catch {
    return shapes;
  }
  for (const [name, fn] of topLevelFunctions(program)) {
    shapes.set(name, shapeOf(fn));
  }
  return shapes;
}

/** Every node of a function, with the kinds of its children, counted. */
function shapeOf(fn: Node): Shape {
  const features = new Map<string, number>();
  let size = 0;
  const visit = (node: Node) => {
    const children = childrenOf(node);
    size++;
    const feature = `${kindOf(node)}(${children.map(kindOf).join(",")})`;
    features.set(feature, (features.get(feature) ?? 0) + 1);
    for (const child of children) visit(child);
  };
  visit(fn);
  return { features, size };
}

/**
 * The top-level functions of a program, exported or not, by name: function
 * declarations and constants holding a function. An overload has no body:
 * the implementation, last, wins.
 */
function* topLevelFunctions(program: Node): Generator<[string, Node]> {
  for (const statement of (program["body"] as Node[] | undefined) ?? []) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ||
      statement.type === "ExportDefaultDeclaration"
        ? (statement["declaration"] as Node | null)
        : statement;
    if (declaration?.type === "FunctionDeclaration") {
      const id = declaration["id"] as { name?: string } | null;
      if (id?.name && declaration["body"]) yield [id.name, declaration];
    } else if (declaration?.type === "VariableDeclaration") {
      yield* functionConstants(declaration);
    }
  }
}

function* functionConstants(declaration: Node): Generator<[string, Node]> {
  for (const declarator of declaration["declarations"] as Node[]) {
    const id = declarator["id"] as { name?: string };
    const init = declarator["init"] as Node | null;
    const isFunction =
      init?.type === "ArrowFunctionExpression" ||
      init?.type === "FunctionExpression";
    if (id.name && init && isFunction) yield [id.name, init];
  }
}

// Calls too common to say anything about what a function does.
const COMMON_CALLS = new Set(
  (
    "if for while switch catch function return typeof await async super " +
    "import push map filter find some every reduce forEach then toString " +
    "get set has add delete join split slice includes keys values entries " +
    "from of isArray log debug info warn error t String Number Boolean Math " +
    "max min floor round ceil Date now Error Promise all resolve trim " +
    "replace test exec sort concat fill at padStart assign stringify parse " +
    "Map Set Array length indexOf " +
    // Canvas drawing: every card makes the same calls, whatever it draws.
    "fillRect strokeRect clearRect fillText strokeText measureText beginPath " +
    "closePath moveTo lineTo arc arcTo rect roundRect fill stroke clip save " +
    "restore translate rotate scale drawImage createLinearGradient " +
    "createRadialGradient addColorStop quadraticCurveTo bezierCurveTo"
  ).split(" ")
);

export function callsIn(body: string, self: string): Set<string> {
  const calls = new Set<string>();
  for (const m of body.matchAll(/([A-Za-z_$][\w$]*)\s*(?:<[^<>()]*>)?\s*\(/g)) {
    const name = m[1]!;
    // Builder setters (`setLabel`, `addComponents`) say what is built, not
    // what for: every button, embed and row makes them.
    if (
      name === self ||
      COMMON_CALLS.has(name) ||
      /^(set|add)[A-Z]/.test(name)
    ) {
      continue;
    }
    calls.add(name);
  }
  return calls;
}

// Words a name is made of that do not tell what it is about.
const STOP_WORDS = new Set(
  (
    "get set is has to the for of a an by from with and or in on at new " +
    "create make build handle do run update fetch load compute find all can " +
    "should as if default data value values item items list info options " +
    "config result async"
  ).split(" ")
);

/** The meaningful words of a camelCase, PascalCase or snake_case name. */
export function nameWords(name: string): Set<string> {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_$]+/)
    .map((w) => w.toLowerCase())
    // Stop words first: "has" and "options" would lose their s otherwise.
    .filter((w) => !STOP_WORDS.has(w))
    .map((w) => w.replace(/(?<=..)s$/, ""))
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
  return new Set(words);
}

/** When two functions count as alike; see similarTo. */
export interface Thresholds {
  /** Share of the heavier name's words both names hold. */
  name: number;
  /** Share of the lighter body's calls both bodies make. */
  calls: number;
  /** Shape alike enough to count on its own, names and calls aside. */
  shape: number;
  /** Shape a name or calls match must also reach, so as not to be a mere homonym. */
  shapeConfirm: number;
  /** Nodes a function needs for its shape alone to count: tiny ones all look alike. */
  minSize: number;
  /**
   * Distinct features it needs for that, too: a function that only builds an
   * object literal or chains a builder's calls repeats one pattern, and every
   * other one doing the same looks alike.
   */
  minDistinct: number;
  /** Share of the smaller shape the bigger one holds, for a copy grown inside another. */
  contained: number;
  /** Nodes the smaller one needs for that: a few lines are in every function. */
  minContainedSize: number;
  /** How many times bigger the other may be: a long function holds every short one. */
  maxGrowth: number;
}

export const THRESHOLDS: Thresholds = {
  name: 0.8,
  calls: 0.6,
  shape: 0.8,
  shapeConfirm: 0.4,
  minSize: 15,
  minDistinct: 10,
  contained: 0.8,
  minContainedSize: 25,
  maxGrowth: 3,
};

// How rare each word, call and shape feature is across the corpus: a word
// every other function name holds ("member", "channel") says little about a
// match, nor does a `return x;` every function has.
const weightsCache = new WeakMap<
  FunctionInfo[],
  {
    word: Map<string, number>;
    call: Map<string, number>;
    feature: Map<string, number>;
  }
>();

function weightsOf(corpus: FunctionInfo[]) {
  let weights = weightsCache.get(corpus);
  if (weights) return weights;
  const wordCount = new Map<string, number>();
  const callCount = new Map<string, number>();
  const featureCount = new Map<string, number>();
  for (const fn of corpus) {
    for (const w of nameWords(fn.name))
      wordCount.set(w, (wordCount.get(w) ?? 0) + 1);
    for (const c of fn.calls) callCount.set(c, (callCount.get(c) ?? 0) + 1);
    for (const f of fn.shape?.features.keys() ?? [])
      featureCount.set(f, (featureCount.get(f) ?? 0) + 1);
  }
  const idf = (counts: Map<string, number>) =>
    new Map(
      [...counts].map(([k, n]) => [k, Math.log((corpus.length + 1) / n)])
    );
  weights = {
    word: idf(wordCount),
    call: idf(callCount),
    feature: idf(featureCount),
  };
  weightsCache.set(corpus, weights);
  return weights;
}

function weight(
  items: Iterable<string>,
  idf: Map<string, number>,
  unseen: number
): number {
  let total = 0;
  for (const item of items) total += idf.get(item) ?? unseen;
  return total;
}

/**
 * How alike two shapes are, from 0 to 1, each feature counted as often as it
 * occurs and weighed by its rarity: `alike`, the weighted Jaccard index (what
 * both share, against all either holds), and `contained`, what both share
 * against the smaller one, high when one was copied inside the other.
 */
export function shapeScore(
  a: Shape,
  b: Shape,
  idf: Map<string, number>,
  unseen: number
): { alike: number; contained: number } {
  let shared = 0;
  let total = 0;
  let inA = 0;
  let inB = 0;
  for (const key of new Set([...a.features.keys(), ...b.features.keys()])) {
    const w = idf.get(key) ?? unseen;
    const x = a.features.get(key) ?? 0;
    const y = b.features.get(key) ?? 0;
    shared += Math.min(x, y) * w;
    total += Math.max(x, y) * w;
    inA += x * w;
    inB += y * w;
  }
  const smaller = Math.min(inA, inB);
  return {
    alike: total > 0 ? shared / total : 0,
    contained: smaller > 0 ? shared / smaller : 0,
  };
}

/**
 * Whether two functions match on their shape alone: alike, both big and
 * varied enough for it to say something; or one contained in the other,
 * grown at most `maxGrowth` times.
 */
function shapeMatch(
  a: FunctionInfo,
  b: FunctionInfo,
  scores: { alike: number; contained: number } | null,
  t: Thresholds
): { byShape: boolean; byContainment: boolean } {
  if (!scores || !a.shape || !b.shape) {
    return { byShape: false, byContainment: false };
  }
  const [smaller, bigger] = [a.shape.size, b.shape.size].sort((x, y) => x - y);
  const varied =
    Math.min(a.shape.features.size, b.shape.features.size) >= t.minDistinct;
  return {
    byShape: varied && scores.alike >= t.shape && smaller! >= t.minSize,
    byContainment:
      varied &&
      scores.contained >= t.contained &&
      smaller! >= t.minContainedSize &&
      bigger! <= smaller! * t.maxGrowth,
  };
}

/** What similarTo computes once about its target, and the corpus' weights. */
interface TargetSide {
  target: FunctionInfo;
  words: Set<string>;
  wordWeight: number;
  callWeight: number;
  idf: {
    word: Map<string, number>;
    call: Map<string, number>;
    feature: Map<string, number>;
  };
  unseen: number;
}

/** `fn` as a candidate for the target, or null when nothing matches. */
function candidateFor(
  side: TargetSide,
  fn: FunctionInfo,
  t: Thresholds
): Candidate | null {
  const { target, idf, unseen } = side;
  const name = nameOverlap(side, fn);
  const calls = callOverlap(side, fn);
  const scores =
    target.shape && fn.shape
      ? shapeScore(target.shape, fn.shape, idf.feature, unseen)
      : null;
  const shape = scores?.alike ?? null;
  const confirmed = shape === null || shape >= t.shapeConfirm;
  const byName = name.score >= t.name && confirmed;
  const byCalls = calls.score >= t.calls && confirmed;
  const { byShape, byContainment } = shapeMatch(target, fn, scores, t);
  if (!byName && !byCalls && !byShape && !byContainment) return null;
  const contained = byContainment && scores ? scores.contained : 0;
  return {
    fn,
    sharedWords: byName ? name.shared : [],
    sharedCalls: byCalls ? calls.shared : [],
    shape: byContainment && !byShape ? contained : (shape ?? undefined),
    score: Math.max(name.score, calls.score, shape ?? 0, contained),
  };
}

/** The words two names share, weighed against the heavier name. */
function nameOverlap(
  side: TargetSide,
  fn: FunctionInfo
): { shared: string[]; score: number } {
  const theirs = nameWords(fn.name);
  const shared = [...side.words].filter((w) => theirs.has(w));
  const heavier = Math.max(
    side.wordWeight,
    weight(theirs, side.idf.word, side.unseen)
  );
  const score =
    heavier > 0 ? weight(shared, side.idf.word, side.unseen) / heavier : 0;
  return { shared, score };
}

/** The calls two bodies share, at least three, weighed against the lighter. */
function callOverlap(
  side: TargetSide,
  fn: FunctionInfo
): { shared: string[]; score: number } {
  const shared = [...side.target.calls].filter((c) => fn.calls.has(c));
  const lighter = Math.min(
    side.callWeight,
    weight(fn.calls, side.idf.call, side.unseen)
  );
  const score =
    shared.length >= 3 && lighter > 0
      ? weight(shared, side.idf.call, side.unseen) / lighter
      : 0;
  return { shared, score };
}

/**
 * The functions of `corpus` most like `target`, best first, at most `limit`.
 * Three signals, each weighed by rarity in the corpus: the words of the names,
 * the calls of the bodies, and the shape of the code, names left out (see
 * shapesIn). A function matches on its shape alone, when both are big enough
 * for it to say something, or on its name or its calls when the shapes agree
 * too, so that a homonym doing something else (`fit` and `fit`) does not
 * match. A function without a shape (its file did not parse) matches on name
 * or calls alone, as before shapes. What it misses: the same job written
 * another way, and a homonym grown far beyond a tiny original (its header
 * weighs most of the original's shape); letting containment confirm a name
 * found the latter only at the cost of more homonyms (measured 2026-12-13).
 * The thresholds were set on the bot's functions against known copies: see
 * THRESHOLDS.
 */
export function similarTo(
  target: FunctionInfo,
  corpus: FunctionInfo[],
  limit = 3,
  overrides: Partial<Thresholds> = {}
): Candidate[] {
  const t = { ...THRESHOLDS, ...overrides };
  const { word, call, feature } = weightsOf(corpus);
  const unseen = Math.log(corpus.length + 1);
  const words = nameWords(target.name);
  const side: TargetSide = {
    target,
    words,
    wordWeight: weight(words, word, unseen),
    callWeight: weight(target.calls, call, unseen),
    idf: { word, call, feature },
    unseen,
  };
  const candidates = corpus
    .filter((fn) => fn.file !== target.file)
    .map((fn) => candidateFor(side, fn, t))
    .filter((c): c is Candidate => c !== null);
  return candidates
    .sort(
      (a, b) =>
        b.score - a.score ||
        byCodePoint(a.fn.file, b.fn.file) ||
        a.fn.line - b.fn.line
    )
    .slice(0, limit);
}

export function describeCandidate(c: Candidate): string {
  const why: string[] = [];
  if (c.sharedWords.length > 0) why.push(`name: ${c.sharedWords.join(", ")}`);
  if (c.sharedCalls.length > 0) why.push(`calls: ${c.sharedCalls.join(", ")}`);
  if (c.shape !== undefined && c.shape >= THRESHOLDS.shapeConfirm) {
    why.push(`shape: ${Math.round(c.shape * 100)} %`);
  }
  return `${c.fn.name}  ${c.fn.file}:${c.fn.line}  ${why.join("; ")}`;
}

export function corpusOf(root: string): FunctionInfo[] {
  return sourceFiles(root).flatMap((file) => {
    const full = path.join(root, file);
    const source = readIfPresent(full);
    return source === null ? [] : functionsIn(file, source);
  });
}

/** What a Write or Edit call adds: its file and the new code, before and after. */
export interface ToolCall {
  file: string;
  before: string;
  after: string;
}

/**
 * The file and the code a hook payload's tool call changes, or null when it
 * is not a Write or Edit of a source file of the bot. `previous` reads the
 * committed version of a written file, so a rewrite does not count the
 * functions it already had as new.
 */
export function toolCallOf(
  payload: unknown,
  root: string,
  previous: (file: string) => string
): ToolCall | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { tool_name: tool, tool_input: input } = payload as {
    tool_name?: unknown;
    tool_input?: Record<string, unknown>;
  };
  if (typeof input?.["file_path"] !== "string") return null;
  const file = path.relative(root, path.resolve(root, input["file_path"]));
  if (!isSourceFile(file)) return null;
  if (tool === "Write" && typeof input["content"] === "string") {
    return { file, before: previous(file), after: input["content"] };
  }
  if (tool === "Edit" && typeof input["new_string"] === "string") {
    const before = input["old_string"];
    return {
      file,
      before: typeof before === "string" ? before : "",
      after: input["new_string"],
    };
  }
  return null;
}

/** The names of the functions `after` declares that `before` did not. */
export function newFunctions(call: ToolCall): string[] {
  const had = new Set(functionsIn(call.file, call.before).map((f) => f.name));
  return functionsIn(call.file, call.after)
    .map((f) => f.name)
    .filter((name) => !had.has(name));
}

export function hookReason(
  findings: { fn: FunctionInfo; candidates: Candidate[] }[]
): string {
  const parts = findings.map(
    ({ fn, candidates }) =>
      `\`${fn.name}\` (${fn.file}:${fn.line}) looks like existing code:\n` +
      candidates.map((c) => `  - ${describeCandidate(c)}`).join("\n")
  );
  return (
    parts.join("\n") +
    "\nRead each candidate before going on. If one already does this, or would with a small change " +
    "(a parameter, a move to #lib), use or extend it and delete the new function; " +
    "if you are moving one of them here, say so and carry on. " +
    "Otherwise say in one sentence why none fits, and carry on."
  );
}

/**
 * Where the hook remembers what it reported: one file per session, in the
 * checkout's own git directory (`.git/omnibot-find-similar/`), which belongs
 * to the user, rather than a shared temporary folder where another account
 * could plant a file or a link under a predictable name.
 */
export function stateFileFor(root: string, session: string): string {
  const key = crypto
    .createHash("sha256")
    .update(`${root}\n${session}`)
    .digest("hex")
    .slice(0, 16);
  return path.join(stateDirOf(root), key);
}

function stateDirOf(root: string): string {
  return execFileSync(
    "git",
    [
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      "omnibot-find-similar",
    ],
    { cwd: root, encoding: "utf8" }
  ).trim();
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Removes the state files of sessions untouched for a day. */
export function forgetOldSessions(dir: string): void {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return; // nothing remembered yet
  }
  for (const name of names) {
    const full = path.join(dir, name);
    try {
      if (Date.now() - fs.statSync(full).mtimeMs > DAY_MS) fs.rmSync(full);
    } catch {
      // Gone already: removed by a concurrent session.
    }
  }
}

/**
 * The checkout an edited file belongs to, as git sees it (real path): a
 * sibling worktree or one under .claude/worktrees/, not only the session's
 * project directory.
 */
export function checkoutOf(
  file: string
): { root: string; file: string } | null {
  try {
    const real = fs.realpathSync(file);
    const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: path.dirname(real),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return { root, file: real };
  } catch {
    return null; // not in a git checkout, or gone
  }
}

/** The hook, on the JSON Claude Code sends; exported so tests run it in-process. */
export function hook(
  stdin: string,
  projectDir = process.env["CLAUDE_PROJECT_DIR"] ?? "."
): void {
  const payload: unknown = JSON.parse(stdin);
  const input = (payload as { tool_input?: { file_path?: unknown } } | null)
    ?.tool_input;
  if (typeof input?.file_path !== "string") return;
  // Most edits are docs, configs or tests: settle them before calling git.
  if (
    !isSourceFile(input.file_path.slice(input.file_path.lastIndexOf("src/")))
  ) {
    return;
  }
  const checkout = checkoutOf(path.resolve(projectDir, input.file_path));
  if (!checkout) return;
  const { root } = checkout;
  const call = toolCallOf(
    {
      ...(payload as object),
      tool_input: { ...input, file_path: checkout.file },
    },
    root,
    (file) => {
      try {
        return execFileSync("git", ["show", `HEAD:${file}`], {
          cwd: root,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        });
      } catch {
        return ""; // a new file
      }
    }
  );
  if (!call) return;
  const names = newFunctions(call);
  if (names.length === 0) return;

  // Once per function and session: a function kept after the hint stays.
  const id = (payload as { session_id?: unknown }).session_id;
  const session = typeof id === "string" ? id : "";
  const stateFile = stateFileFor(root, session);
  let remembered = "";
  try {
    remembered = fs.readFileSync(stateFile, "utf8");
  } catch {
    // First report of this session.
  }
  const reported = new Set(remembered.split("\n"));
  const fresh = names.filter((n) => !reported.has(`${call.file}#${n}`));
  if (fresh.length === 0) return;

  const corpus = corpusOf(root);
  const findings = corpus
    .filter((fn) => fn.file === call.file && fresh.includes(fn.name))
    .map((fn) => ({ fn, candidates: similarTo(fn, corpus) }))
    .filter((f) => f.candidates.length > 0);
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  forgetOldSessions(path.dirname(stateFile));
  fs.appendFileSync(
    stateFile,
    fresh.map((n) => `${call.file}#${n}\n`).join("")
  );
  if (findings.length === 0) return;
  process.stdout.write(
    JSON.stringify({ decision: "block", reason: hookReason(findings) }) + "\n"
  );
}

/**
 * The functions of src/ that HEAD adds since the merge base of `base`, with
 * the existing ones they look like, printed as the command prints them.
 * Exported so tests run it in-process.
 */
export function since(base: string, cwd = process.cwd()): number {
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  let root: string;
  let mergeBase: string;
  try {
    root = git("rev-parse", "--show-toplevel").trim();
    mergeBase = git("merge-base", base, "HEAD").trim();
  } catch {
    process.stderr.write(`find-similar: no merge base of ${base} and HEAD\n`);
    return 2;
  }
  // A moved file is read at its old path, else all its functions look new.
  const changed = git(
    "-c",
    "core.quotePath=false",
    "diff",
    "--name-status",
    "--find-renames",
    "--diff-filter=AMR",
    mergeBase,
    "HEAD"
  );
  const renamed = renamesIn(changed);
  const files = changed
    .split("\n")
    .map((line) => line.split("\t").at(-1) ?? "")
    .filter((file) => file && isSourceFile(file));
  const added = files.flatMap((file) => {
    let before = "";
    try {
      before = git("show", `${mergeBase}:${renamed.get(file) ?? file}`);
    } catch {
      // A new file: every function is added.
    }
    const after = readIfPresent(path.join(root, file)) ?? "";
    return newFunctions({ file, before, after }).map((name) => ({
      file,
      name,
    }));
  });
  if (added.length === 0) return 0;
  const corpus = corpusOf(root);
  for (const fn of corpus.filter((f) =>
    added.some((a) => a.file === f.file && a.name === f.name)
  )) {
    const candidates = similarTo(fn, corpus);
    if (candidates.length === 0) continue;
    process.stdout.write(
      `${fn.name}  ${fn.file}:${fn.line}\n` +
        candidates.map((c) => `  ${describeCandidate(c)}\n`).join("")
    );
  }
  return 0;
}

/** The command, from `cwd`; exported so tests run it in-process. */
export function command(
  args: string[],
  cwd = process.env["INIT_CWD"] ?? process.cwd()
): number {
  const [target, ...names] = args;
  if (!target || target.startsWith("-")) {
    process.stderr.write(
      "usage: node scripts/duplicates/find-similar.ts <file> [<function>...] | --since <base> | --hook\n"
    );
    return 2;
  }
  // Relative to where pnpm was called from; searched in the file's own
  // checkout, a sibling worktree included.
  const checkout = checkoutOf(path.resolve(cwd, target));
  if (!checkout) {
    process.stderr.write(`find-similar: no file ${target} in a git checkout\n`);
    return 2;
  }
  const { root } = checkout;
  const file = path.relative(root, checkout.file);
  const corpus = corpusOf(root);
  const own = functionsIn(file, fs.readFileSync(path.join(root, file), "utf8"));
  const unknown = names.filter((n) => !own.some((f) => f.name === n));
  if (unknown.length > 0) {
    process.stderr.write(
      `find-similar: ${file} declares no top-level function ${unknown.join(", ")}\n`
    );
    return 2;
  }
  for (const fn of own.filter(
    (f) => names.length === 0 || names.includes(f.name)
  )) {
    const candidates = similarTo(fn, corpus);
    if (candidates.length === 0) continue;
    process.stdout.write(
      `${fn.name}  ${fn.file}:${fn.line}\n` +
        candidates.map((c) => `  ${describeCandidate(c)}\n`).join("")
    );
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === "--hook") {
    // A hook that fails must not get in the way of the edit: report and pass.
    try {
      hook(fs.readFileSync(0, "utf8"));
    } catch (err) {
      process.stderr.write(`find-similar: ${String(err)}\n`);
    }
  } else if (args[0] === "--since" && args[1]) {
    process.exitCode = since(args[1]);
  } else {
    process.exitCode = command(args);
  }
}
