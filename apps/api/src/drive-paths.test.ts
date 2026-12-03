import { describe, expect, it } from "vitest";
import {
  AGENTS,
  DOCUMENTS,
  fileName,
  homePath,
  isHomeFolder,
  nameOf,
  parentOf,
  trailOf,
} from "./drive-paths.js";

describe("homePath", () => {
  it("reads every spelling of home as home", () => {
    for (const raw of ["", "/", "~", "~/", "//", "~//"]) {
      expect(homePath(raw), raw).toBe("");
    }
  });

  it("strips the home prefix and leading slashes", () => {
    expect(homePath("~/Documents/a.md")).toBe("Documents/a.md");
    expect(homePath("/Documents/a.md")).toBe("Documents/a.md");
    expect(homePath("Documents/a.md")).toBe("Documents/a.md");
  });

  it("collapses empty segments and trailing slashes", () => {
    expect(homePath("Documents//notes///a.md")).toBe("Documents/notes/a.md");
    expect(homePath("Documents/notes/")).toBe("Documents/notes");
  });

  it("refuses anything that could climb out of the home", () => {
    for (const raw of [
      "..",
      "../etc",
      "~/..",
      "Documents/../../etc/passwd",
      "Documents/./a.md",
      "~/./.",
      "a/.../b",
    ]) {
      expect(homePath(raw), raw).toBeNull();
    }
  });

  it("refuses backslashes, control characters and non-strings", () => {
    expect(homePath("Documents\\..\\secret")).toBeNull();
    expect(homePath("Documents/a\u0000.md")).toBeNull();
    expect(homePath("Documents/a\nb")).toBeNull();
    expect(homePath(null)).toBeNull();
    expect(homePath(42)).toBeNull();
    expect(homePath(["Documents"])).toBeNull();
  });

  it("refuses paths that are too long, too deep, or named too long", () => {
    expect(homePath("a".repeat(2000))).toBeNull();
    expect(homePath(Array.from({ length: 40 }, () => "a").join("/"))).toBeNull();
    expect(homePath(`Documents/${"a".repeat(300)}`)).toBeNull();
  });

  it("keeps names that only look suspicious", () => {
    // A leading dot is a hidden file, not an escape, and `.agents` is one.
    expect(homePath("~/.agents/abc/scratch.md")).toBe(".agents/abc/scratch.md");
    expect(homePath("Documents/.hidden")).toBe("Documents/.hidden");
    expect(homePath("Documents/a..b.md")).toBe("Documents/a..b.md");
    expect(homePath("Documents/Q4 report (final).pdf")).toBe("Documents/Q4 report (final).pdf");
    expect(homePath("Documents/日本語.md")).toBe("Documents/日本語.md");
  });
});

describe("fileName", () => {
  it("accepts one plain segment, trimmed", () => {
    expect(fileName("  notes.md  ")).toBe("notes.md");
    expect(fileName("Q4 report.pdf")).toBe("Q4 report.pdf");
    expect(fileName("~weird")).toBe("~weird");
  });

  it("refuses anything that is a path rather than a name", () => {
    for (const raw of ["", "   ", "a/b", "a\\b", "..", ".", "...", ".keep", "a\u0000b", null]) {
      expect(fileName(raw), String(raw)).toBeNull();
    }
    expect(fileName("a".repeat(300))).toBeNull();
  });
});

describe("path arithmetic", () => {
  it("splits parents from names", () => {
    expect(parentOf("Documents/notes/a.md")).toBe("Documents/notes");
    expect(parentOf("Documents")).toBe("");
    expect(nameOf("Documents/notes/a.md")).toBe("a.md");
    expect(nameOf("Documents")).toBe("Documents");
  });

  it("builds a breadcrumb trail", () => {
    expect(trailOf("")).toEqual([]);
    expect(trailOf("Documents/notes")).toEqual([
      { name: "Documents", path: "Documents" },
      { name: "notes", path: "Documents/notes" },
    ]);
  });

  it("knows the folders every home has", () => {
    expect(isHomeFolder(DOCUMENTS)).toBe(true);
    expect(isHomeFolder(AGENTS)).toBe(true);
    expect(isHomeFolder("Documents/notes")).toBe(false);
    expect(isHomeFolder("")).toBe(false);
  });
});
