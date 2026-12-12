import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkRelease, main, packedManifest } from "./check-npm-release.js";

const VERSION = "7.0.3";
const LINUX = "@typescript/typescript-linux-x64";
const MAIN_TGZ = "https://registry.npmjs.org/typescript/-/typescript-7.0.3.tgz";
const LINUX_TGZ = `https://registry.npmjs.org/${LINUX}/-/typescript-linux-x64-${VERSION}.tgz`;
const RELEASE =
  "https://api.github.com/repos/microsoft/TypeScript/releases/tags/v7.0.3";

/** An npm tarball: `package/package.json` and a file, gzipped. */
function tgz(packageJson: object, extra = "code"): Buffer {
  const entry = (name: string, content: string) => {
    const body = Buffer.from(content);
    const header = Buffer.alloc(512);
    header.write(name, 0, "latin1");
    header.write("0000644\0", 100);
    header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
    header.write("0", 156);
    header.write("        ", 148);
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
    const padding = Buffer.alloc((512 - (body.length % 512)) % 512);
    return Buffer.concat([header, body, padding]);
  };
  return gzipSync(
    Buffer.concat([
      entry("package/lib/tsc", extra),
      entry("package/package.json", JSON.stringify(packageJson)),
      Buffer.alloc(1024),
    ])
  );
}

const MAIN_PACKED = {
  name: "typescript",
  bin: { tsc: "./bin/tsc" },
  optionalDependencies: { [LINUX]: VERSION },
};
const LINUX_PACKED = { name: LINUX, os: ["linux"], cpu: ["x64"] };
/** The registry's manifest of the genuine tarball, as npm rewrites it. */
const MAIN_SERVED = {
  bin: { tsc: "bin/tsc" },
  dependencies: { [LINUX]: VERSION },
  optionalDependencies: { [LINUX]: VERSION },
};

const sha256 = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

interface World {
  /** What npm serves: tarball and manifest of each package. */
  main?: { tarball: Buffer; manifest: object };
  linux?: { tarball: Buffer; manifest: object };
  /** The release's files, name → content GitHub hashed. */
  assets?: Record<string, Buffer>;
  releaseStatus?: number;
}

const GENUINE_MAIN = { tarball: tgz(MAIN_PACKED), manifest: MAIN_SERVED };
const GENUINE_LINUX = { tarball: tgz(LINUX_PACKED), manifest: LINUX_PACKED };
const GENUINE_ASSETS = {
  "typescript.tgz": GENUINE_MAIN.tarball,
  "typescript-linux-x64.tgz": GENUINE_LINUX.tarball,
};

function world({
  main = GENUINE_MAIN,
  linux = GENUINE_LINUX,
  assets = GENUINE_ASSETS,
  releaseStatus = 200,
}: World = {}) {
  const responses: Record<string, () => Response> = {
    [`https://registry.npmjs.org/typescript/${VERSION}`]: () =>
      Response.json({ ...main.manifest, dist: { tarball: MAIN_TGZ } }),
    [`https://registry.npmjs.org/${LINUX}/${VERSION}`]: () =>
      Response.json({ ...linux.manifest, dist: { tarball: LINUX_TGZ } }),
    [RELEASE]: () =>
      Response.json(
        {
          assets: [
            ...Object.entries(assets).map(([name, content]) => ({
              name,
              digest: `sha256:${sha256(content)}`,
            })),
            { name: "notes.txt", digest: null },
          ],
        },
        { status: releaseStatus }
      ),
    [MAIN_TGZ]: () => new Response(new Uint8Array(main.tarball)),
    [LINUX_TGZ]: () => new Response(new Uint8Array(linux.tarball)),
  };
  const fetchImpl = vi.fn((input: string | URL | Request) => {
    const respond = responses[String(input)];
    return Promise.resolve(
      respond ? respond() : new Response("", { status: 404 })
    );
  });
  return fetchImpl as unknown as typeof fetch & typeof fetchImpl;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("packedManifest", () => {
  it("reads package/package.json past the other files", () => {
    expect(packedManifest(tgz(LINUX_PACKED, "x".repeat(700)))).toEqual(
      LINUX_PACKED
    );
  });

  it("is null for a tarball without one", () => {
    expect(packedManifest(gzipSync(Buffer.alloc(1024)))).toBeNull();
  });
});

describe("checkRelease", () => {
  it("accepts the main and platform tarballs the release carries", async () => {
    expect(await checkRelease("typescript", VERSION, world())).toEqual([
      { name: "typescript", problem: null },
      { name: LINUX, problem: null },
    ]);
  });

  it("names a tarball npm serves that differs from the release's", async () => {
    const forged = tgz(LINUX_PACKED, "forged");
    const [, linux] = await checkRelease(
      "typescript",
      VERSION,
      world({ linux: { ...GENUINE_LINUX, tarball: forged } })
    );
    expect(linux).toEqual({
      name: LINUX,
      problem: `npm serves sha256 ${sha256(forged)}, the release typescript-linux-x64.tgz ${sha256(GENUINE_LINUX.tarball)}`,
    });
  });

  it("refuses a dependency npm's manifest adds to the genuine tarball", async () => {
    const outcomes = await checkRelease(
      "typescript",
      VERSION,
      world({
        main: {
          ...GENUINE_MAIN,
          manifest: {
            ...MAIN_SERVED,
            dependencies: { ...MAIN_SERVED.dependencies, evil: "1.0.0" },
          },
        },
      })
    );
    expect(outcomes).toEqual([
      {
        name: "typescript",
        problem:
          "npm's manifest differs from the tarball's package.json: dependencies",
      },
    ]);
  });

  it("refuses an install script only npm's manifest has", async () => {
    const [, linux] = await checkRelease(
      "typescript",
      VERSION,
      world({
        linux: {
          ...GENUINE_LINUX,
          manifest: { ...LINUX_PACKED, hasInstallScript: true },
        },
      })
    );
    expect(linux).toEqual({
      name: LINUX,
      problem:
        "npm's manifest differs from the tarball's package.json: installScripts",
    });
  });

  it("refuses a libc only npm's manifest gives a platform package", async () => {
    const [, linux] = await checkRelease(
      "typescript",
      VERSION,
      world({
        linux: {
          ...GENUINE_LINUX,
          manifest: { ...LINUX_PACKED, libc: ["musl"] },
        },
      })
    );
    expect(linux).toEqual({
      name: LINUX,
      problem: "npm's manifest differs from the tarball's package.json: libc",
    });
  });

  it("refuses a dependency of the release that is no platform package", async () => {
    const packed = {
      ...MAIN_PACKED,
      optionalDependencies: {
        ...MAIN_PACKED.optionalDependencies,
        other: "1.0.0",
      },
    };
    const tarball = tgz(packed);
    const outcomes = await checkRelease(
      "typescript",
      VERSION,
      world({
        main: {
          tarball,
          manifest: {
            ...MAIN_SERVED,
            dependencies: packed.optionalDependencies,
            optionalDependencies: packed.optionalDependencies,
          },
        },
        assets: { ...GENUINE_ASSETS, "typescript.tgz": tarball },
      })
    );
    expect(outcomes[2]).toEqual({
      name: "other",
      problem: "not a platform package of the release",
    });
  });

  it("refuses a platform package at another version", async () => {
    const packed = {
      ...MAIN_PACKED,
      optionalDependencies: { [LINUX]: "7.0.2" },
    };
    const tarball = tgz(packed);
    const outcomes = await checkRelease(
      "typescript",
      VERSION,
      world({
        main: {
          tarball,
          manifest: {
            ...MAIN_SERVED,
            dependencies: packed.optionalDependencies,
            optionalDependencies: packed.optionalDependencies,
          },
        },
        assets: { ...GENUINE_ASSETS, "typescript.tgz": tarball },
      })
    );
    expect(outcomes[1]).toEqual({
      name: LINUX,
      problem: "at 7.0.2, not 7.0.3",
    });
  });

  it("refuses a package the release does not carry", async () => {
    const [main] = await checkRelease(
      "typescript",
      VERSION,
      world({ assets: { "typescript-linux-x64.tgz": GENUINE_LINUX.tarball } })
    );
    expect(main).toEqual({
      name: "typescript",
      problem: "typescript.tgz missing from the release",
    });
  });

  it("sends the token to GitHub only", async () => {
    const fetchImpl = world();
    await checkRelease("typescript", VERSION, fetchImpl, "secret");
    const authorized = fetchImpl.mock.calls.filter(([, init]) =>
      JSON.stringify(init?.headers ?? {}).includes("secret")
    );
    expect(authorized.map(([url]) => url)).toEqual([RELEASE]);
  });

  it("refuses a version that would change the URLs it fetches", async () => {
    const fetchImpl = world();
    await expect(
      checkRelease("typescript", "7.0.2/../../users", fetchImpl)
    ).rejects.toThrow("7.0.2/../../users: not a version");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("downloads no tarball from outside the npm registry", async () => {
    const elsewhere = "https://attacker.example/typescript.tgz";
    const genuine = world();
    const fetchImpl = vi.fn((input: string | URL | Request) =>
      String(input) === `https://registry.npmjs.org/typescript/${VERSION}`
        ? Promise.resolve(
            Response.json({ ...MAIN_SERVED, dist: { tarball: elsewhere } })
          )
        : genuine(input)
    );

    const outcomes = await checkRelease(
      "typescript",
      VERSION,
      fetchImpl as unknown as typeof fetch
    );

    expect(outcomes[0]).toEqual({
      name: "typescript",
      problem: `npm points its tarball elsewhere than ${MAIN_TGZ}: ${elsewhere}`,
    });
    expect(fetchImpl).not.toHaveBeenCalledWith(elsewhere);
  });

  it("fails on a package it has no release source for", async () => {
    await expect(checkRelease("lefthook", "2.3.1", world())).rejects.toThrow(
      "lefthook: no GitHub release source known"
    );
  });
});

describe("main", () => {
  function run(args: string[], fetchImpl: typeof fetch) {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    return main(args, fetchImpl).then((status) => ({
      status,
      stdout: log.mock.calls.map((call) => call.join(" ")).join("\n"),
      stderr: error.mock.calls.map((call) => call.join(" ")).join("\n"),
    }));
  }

  it("says every tarball matches", async () => {
    const { status, stdout } = await run(["typescript", VERSION], world());
    expect(status).toBe(0);
    expect(stdout).toBe(
      `✓ typescript\n✓ ${LINUX}\nAll 2 tarballs match the GitHub release.`
    );
  });

  it("says not to merge when one differs", async () => {
    const { status, stdout } = await run(
      ["typescript", VERSION],
      world({ main: { ...GENUINE_MAIN, tarball: tgz(MAIN_PACKED, "forged") } })
    );
    expect(status).toBe(1);
    expect(stdout).toContain("✗ typescript: npm serves sha256");
    expect(stdout).toContain(
      "1 of 1 tarballs do not match the GitHub release: do not merge."
    );
  });

  it("reports a release GitHub does not have", async () => {
    const { status, stderr } = await run(
      ["typescript", VERSION],
      world({ releaseStatus: 404 })
    );
    expect(status).toBe(1);
    expect(stderr).toBe(`${RELEASE}: HTTP 404`);
  });

  it("keeps what it prints on one line, so no workflow command slips in", async () => {
    const { status, stderr } = await run(
      ["typescript\n::error::forged", VERSION],
      world()
    );
    expect(status).toBe(1);
    expect(stderr.split("\n")).toHaveLength(1);
    expect(stderr).not.toMatch(/^::/m);
  });

  it.each([[[]], [["typescript"]], [["typescript", VERSION, "extra"]]])(
    "shows its usage for %j",
    async (args) => {
      const { status, stderr } = await run(args, world());
      expect(status).toBe(2);
      expect(stderr).toContain("usage:");
    }
  );
});
