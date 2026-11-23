import { describe, it, expect } from "vitest";
import { decodeHighlights } from "#lib/highlight-encoding.js";
import { highlightFiles, stylesheet } from "./syntax-highlighting";

const toChunk = (startLineNumber: number, ...texts: Array<string>) => ({
  startLineNumber,
  lines: texts.map((text) => ({ text, matchRanges: [] })),
});

// GitHub light theme colors.
const foreground = "#24292e";
const keyword = "#d73a49";
const string = "#032f62";
const constant = "#005cc5";
const comment = "#6a737d";

// Resolves each token's style class to the light color the stylesheet gives it.
const lightDeclarations = new Map(
  stylesheet
    .match(/^:root\{([^}]*)\}/)![1]
    .split(";")
    .filter(Boolean)
    .map((d) => d.split(":").map((s) => s.trim()) as [string, string]),
);
const classColors = new Map(
  [...stylesheet.matchAll(/\.hl-(\d+)\{color:var\(([^)]+)\)/g)].map(
    ([, styleClass, property]) => [
      Number(styleClass),
      lightDeclarations.get(property),
    ],
  ),
);
const colors = (highlights: string | undefined) =>
  highlights &&
  decodeHighlights(highlights).map(([length, styleClass]) => [
    length,
    classColors.get(styleClass),
  ]);

const highlight = (
  language: string,
  ...chunks: Array<ReturnType<typeof toChunk>>
) => highlightFiles([{ language, chunks }])[0];

describe("highlightFiles", () => {
  it("covers each line with styled tokens", () => {
    const chunk = toChunk(
      1,
      'const s = "🦀 crab";',
      "",
      "let crlf = 1;\r",
      "\r",
      `const long = "${"x".repeat(1200)}";`,
      "",
    );
    const [highlighted] = highlight("TypeScript", chunk);

    expect(highlighted).toHaveLength(chunk.lines.length);
    expect(colors(highlighted[0].highlights)).toEqual([
      [6, keyword],
      [2, foreground],
      [2, keyword],
      [9, string],
      [1, foreground],
    ]);
    for (const i of [0, 1, 2, 3, 5]) {
      const { text, highlights = "" } = highlighted[i];
      expect(
        decodeHighlights(highlights).reduce((sum, [length]) => sum + length, 0),
      ).toBe(text.length);
    }
    // Overlong lines are left plain.
    expect(highlighted[4].highlights).toBeUndefined();
  });

  it("merges adjacent tokens that render the same", () => {
    const [[line]] = highlight("TypeScript", toChunk(1, "f(a, [b], {c})"));
    const classes = decodeHighlights(line.highlights!).map(([, c]) => c);
    expect(classes.every((c, i) => c !== classes[i - 1])).toBe(true);
  });

  it("renders brackets and delimiters as plain code", () => {
    const [[line]] = highlight("JSON", toChunk(1, '{"key": 1}'));
    expect(colors(line.highlights)).toEqual([
      [1, foreground],
      [5, constant],
      [2, foreground],
      [1, constant],
      [1, foreground],
    ]);
  });

  it("highlights touching chunks together, regardless of their order", () => {
    const [afterComment, commentStart, distant] = highlight(
      "TypeScript",
      toChunk(3, "end */", "x = 1;"),
      toChunk(1, "/* start", "middle"),
      toChunk(10, "end */"),
    );
    expect(colors(commentStart[1].highlights)).toEqual([[6, comment]]);
    expect(colors(afterComment[0].highlights)).toEqual([[6, comment]]);
    expect(colors(afterComment[1].highlights)?.[0]).toEqual([2, foreground]);
    // A chunk that doesn't touch the comment isn't highlighted as one.
    expect(colors(distant[0].highlights)).not.toEqual([[6, comment]]);
  });

  it("maps linguist language names", () => {
    const [[line]] = highlight("Common Lisp", toChunk(1, "(defun f (x) x)"));
    expect(line.highlights).toBeDefined();
  });

  it("leaves plain text and unsupported languages unhighlighted", () => {
    for (const language of ["Text", "Brainfuck", "M"]) {
      expect(highlight(language, toChunk(1, "Hello world"))).toEqual([
        toChunk(1, "Hello world").lines,
      ]);
    }
  });

  it("highlights every file's first chunks before any file's later ones", () => {
    const file = {
      language: "TypeScript",
      chunks: [toChunk(1, "a"), toChunk(10, "b")],
    };
    // Each chunk is a single token.
    const [first, second] = highlightFiles([file, file], 2);
    for (const [firstChunk, secondChunk] of [first, second]) {
      expect(firstChunk[0].highlights).toBeDefined();
      expect(secondChunk[0].highlights).toBeUndefined();
    }
  });

  it("stops highlighting mid-chunk when the budget runs out", () => {
    const lines = ["/*", ...Array<string>(100).fill("a comment line"), "*/"];
    const [highlighted] = highlightFiles(
      [{ language: "TypeScript", chunks: [toChunk(1, ...lines)] }],
      50,
    )[0];
    const lastHighlighted = highlighted.findLastIndex((l) => l.highlights);
    expect(lastHighlighted).toBeGreaterThan(10);
    expect(lastHighlighted).toBeLessThan(lines.length - 1);
    expect(highlighted.slice(lastHighlighted + 1)).toEqual(
      lines
        .slice(lastHighlighted + 1)
        .map((text) => ({ text, matchRanges: [] })),
    );
    // The lexer keeps its state across the budget's batches of lines.
    for (const { text, highlights } of highlighted.slice(1, lastHighlighted)) {
      expect(colors(highlights)).toEqual([[text.length, comment]]);
    }
  });
});

describe("stylesheet", () => {
  it("applies the theme's font styles", () => {
    for (const declaration of [
      "--hls-emphasis-font-style: italic;",
      "--hls-emphasis-strong-font-weight: 700;",
      "--hls-markup-strikethrough-text-decoration: line-through;",
    ]) {
      expect(stylesheet).toContain(declaration);
    }
    expect(stylesheet).toMatch(
      /\.hl-\d+\{color:var\(--hls-markup-strikethrough\);font-style:var\(--hls-markup-strikethrough-font-style\);font-weight:var\(--hls-markup-strikethrough-font-weight\);text-decoration:var\(--hls-markup-strikethrough-text-decoration\)\}/,
    );
  });
});
