import {
  codeToTokens,
  isSupportedLanguage,
  type Lang,
  StreamTokenizer,
  type ThemedToken,
  tokenNames,
} from "@pierre/highlights";
import {
  cssVariables,
  githubDark,
  githubLight,
  toCSS,
} from "@pierre/highlights/themes";
import type { ContentLine } from "./content-parser";
import {
  encodeHighlightToken,
  maxStyleClasses,
} from "#lib/highlight-encoding.js";

export type HighlightedLine = ContentLine & {
  // When present, encodes tokens covering the entire line; see
  // `highlight-encoding`. Each token's style class is styled by the
  // `hl-${styleClass}` class in `stylesheet`. Style classes rather than colors
  // keep the result independent of the browser's color scheme, which the server
  // can't know.
  readonly highlights?: string;
};

const toHighlightsLanguage = (linguistLanguage: string): string => {
  // This is the same normalization that zoekt applies when querying go-enry,
  // and it seems to be good enough for us querying highlights as well.
  const language = linguistLanguage.toLowerCase();
  // ... except when it isn't. go-enry (backed by linguist) and highlights just
  // seem to have fundamentally different lineages, we have no hope but to do
  // some remappings. TODO perhaps these should be upstreamed as aliases in
  // highlights.
  switch (language) {
    case "1c enterprise":
      return "1c";
    case "common lisp":
      return "lisp";
    case "emacs lisp":
      return "emacs-lisp";
    case "fortran free form":
      return "fortran-free-form";
    case "gettext catalog":
      return "po";
    case "git commit":
      return "git-commit";
    case "glimmer js":
      return "glimmer-js";
    case "glimmer ts":
      return "glimmer-ts";
    case "godot resource":
      return "gdresource";
    case "html+erb":
      return "erb";
    case "json with comments":
      return "jsonc";
    case "lean 4":
      return "lean4";
    case "m":
      // Linguist's M is MUMPS, but highlights treats `m` as Objective-C.
      return "text";
    case "objective-c++":
      return "objective-cpp";
    case "protocol buffer":
      return "protobuf";
    case "regular expression":
      return "regexp";
    case "ros interface":
      return "rosmsg";
    case "ssh config":
      return "ssh-config";
    case "vim script":
      return "viml";
    case "visual basic .net":
      return "vbnet";
    case "webassembly":
      return "wasm";
    case "wolfram language":
      return "wolfram";
    default:
      return language;
  }
};

// Tokenizing with the `cssVariables` theme names each token's type in its
// color, as a custom property that `toCSS` defines.
const toCustomProperty = (tokenName: string) =>
  `--hls-${tokenName.replace(/[._]/g, "-")}`;
const tokenTypesByColor = new Map(
  tokenNames.map((name, type) => [`var(${toCustomProperty(name)})`, type]),
);
const foregroundType = tokenNames.indexOf("foreground");

const lightCSS = toCSS(githubLight, { fontStyle: true });
const darkCSS = toCSS(githubDark, { fontStyle: true });
const parseDeclarations = (css: string) =>
  new Map(
    css
      .split(";")
      .filter(Boolean)
      .map((declaration) => {
        const [property, value] = declaration.split(":");
        return [property.trim(), value.trim()];
      }),
  );
const themeDeclarations = [
  parseDeclarations(lightCSS),
  parseDeclarations(darkCSS),
];

// The GitHub themes color brackets like constants and delimiters like
// keywords, which is far noisier than GitHub itself; render them as plain code,
// like the token types that the themes don't color at all.
const neutralTokenName = /^punctuation\.(bracket|delimiter)(\.|$)/;
const colorProperty = (tokenName: string) =>
  neutralTokenName.test(tokenName) ||
  !themeDeclarations[0].has(toCustomProperty(tokenName))
    ? toCustomProperty("foreground")
    : toCustomProperty(tokenName);
const fontProperties = ["font-style", "font-weight", "text-decoration"];

// Most token types render exactly like some other type. Giving each distinct
// rendering one style class lets adjacent tokens that look the same merge,
// which makes far fewer tokens to send and render.
const styleClassNames: Array<string> = [];
const styleClassOfType = (() => {
  const styleClassesByRendering = new Map<string, number>();
  return Uint8Array.from(tokenNames, (name) => {
    const rendering = themeDeclarations
      .flatMap((declarations) => [
        declarations.get(colorProperty(name)),
        ...fontProperties.map((property) =>
          declarations.get(`${toCustomProperty(name)}-${property}`),
        ),
      ])
      .join(";");
    let styleClass = styleClassesByRendering.get(rendering);
    if (styleClass === undefined) {
      styleClass = styleClassNames.push(name) - 1;
      styleClassesByRendering.set(rendering, styleClass);
    }
    return styleClass;
  });
})();
if (styleClassNames.length > maxStyleClasses) {
  throw new Error(
    `Too many highlight style classes: ${styleClassNames.length}`,
  );
}
const foregroundClass = styleClassOfType[foregroundType];

export const stylesheet = [
  `:root{${lightCSS}}`,
  `@media (prefers-color-scheme: dark){:root{${darkCSS}}}`,
  ...styleClassNames.map((name, styleClass) => {
    const fonts = fontProperties
      .map(
        (property) => `${property}:var(${toCustomProperty(name)}-${property})`,
      )
      .join(";");
    return `.hl-${styleClass}{color:var(${colorProperty(name)});${fonts}}`;
  }),
].join("");

// Lines this long are probably minified web assets or otherwise low-signal,
// and would render an excessive number of elements.
const maxLineLength = 1000;
const tokenizeOptions = (lang: Lang) => ({
  lang,
  theme: cssVariables,
});

// Building token objects, encoding them, and sending and rendering them all
// cost CPU on this single-threaded server roughly in proportion to the number
// of tokens. Data files like CSVs and JSON fixtures produce many times more
// tokens per character than code, so a response's highlighting is capped at
// this many tokens, beyond which lines are left plain. Typical results come
// nowhere near it.
const defaultTokenBudget = 200_000;

// A token has at least one character, so tokenizing no more characters than
// the remaining budget can't exceed it.
const tokenizeWithinBudget = (
  texts: ReadonlyArray<string>,
  lang: Lang,
  budget: number,
): Array<ReadonlyArray<ThemedToken>> => {
  const code = texts.join("\n");
  if (code.length <= budget) {
    return codeToTokens(code, tokenizeOptions(lang)).tokens;
  }
  // Otherwise, tokenize the lines in batches that fit what remains of the
  // budget, keeping the lexer's state between them, until it runs out.
  const stream = new StreamTokenizer(tokenizeOptions(lang));
  try {
    const tokens: Array<ReadonlyArray<ThemedToken>> = [];
    let remaining = budget;
    while (tokens.length < texts.length && remaining > 0) {
      const start = tokens.length;
      let end = start + 1;
      let length = texts[start].length + 1;
      while (
        end < texts.length &&
        length + texts[end].length + 1 <= remaining
      ) {
        length += texts[end++].length + 1;
      }
      for (const line of stream.pushCode(
        `${texts.slice(start, end).join("\n")}\n`,
      )) {
        tokens.push(line);
        remaining -= line.length;
      }
    }
    return tokens;
  } finally {
    stream.dispose();
  }
};

let scratch = Buffer.alloc(16 * 1024);

const encodeLine = (
  text: string,
  tokens: ReadonlyArray<ThemedToken>,
): string => {
  // Each token's encoding is at most 8 bytes, plus one for the uncovered
  // remainder below.
  if (scratch.length < (tokens.length + 1) * 8) {
    scratch = Buffer.alloc((tokens.length + 1) * 8);
  }
  let offset = 0;
  let covered = 0;
  let pendingClass = -1;
  let pendingLength = 0;
  const push = (length: number, styleClass: number) => {
    if (styleClass === pendingClass) {
      pendingLength += length;
    } else {
      if (pendingClass >= 0) {
        offset = encodeHighlightToken(
          scratch,
          offset,
          pendingLength,
          pendingClass,
        );
      }
      pendingClass = styleClass;
      pendingLength = length;
    }
    covered += length;
  };
  for (const { content, color = "" } of tokens) {
    push(
      content.length,
      styleClassOfType[tokenTypesByColor.get(color) ?? foregroundType],
    );
  }
  // highlights leaves the trailing \r of CRLF line endings out of its tokens.
  if (covered < text.length) {
    push(text.length - covered, foregroundClass);
  }
  if (pendingClass >= 0) {
    offset = encodeHighlightToken(scratch, offset, pendingLength, pendingClass);
  }
  return scratch.toString("latin1", 0, offset);
};

/** Highlights lines within `budget` tokens, returning the tokens used. */
const highlightLines = (
  lines: ReadonlyArray<ContentLine>,
  lang: Lang,
  budget: number,
): { lines: Array<HighlightedLine>; tokens: number } => {
  try {
    const tokens = tokenizeWithinBudget(
      // highlights' own `tokenizeMaxLineLength` still lexes overlong lines in
      // full, which costs time in proportion to their length, before
      // discarding their tokens. Not lexing them at all can misjudge the
      // lexer state for the lines after them, like when an overlong line
      // opens a multi-line string, but that's rare and short-lived.
      lines.map(({ text }) => (text.length < maxLineLength ? text : "")),
      lang,
      budget,
    );
    return {
      lines: lines.map((line, i) =>
        i < tokens.length && line.text.length < maxLineLength
          ? { ...line, highlights: encodeLine(line.text, tokens[i]) }
          : line,
      ),
      tokens: tokens.reduce((sum, { length }) => sum + length, 0),
    };
  } catch (error) {
    // Highlighting is a nice-to-have; failures should degrade to plain text
    // rather than fail the search.
    console.error("Syntax highlighting failed for %s", lang, error);
    return { lines: [...lines], tokens: 0 };
  }
};

type HighlightableFile = {
  readonly language: string;
  readonly chunks: ReadonlyArray<{
    readonly startLineNumber: number;
    readonly lines: ReadonlyArray<ContentLine>;
  }>;
};

/**
 * Highlights the lines of each file's chunks, returning them in the same
 * order as the files and their chunks. Lines beyond the budget of tokens are
 * left plain.
 */
export const highlightFiles = (
  files: ReadonlyArray<HighlightableFile>,
  tokenBudget = defaultTokenBudget,
): Array<Array<Array<HighlightedLine>>> => {
  const highlighted: Array<Array<Array<HighlightedLine>>> = files.map(
    ({ chunks }) => chunks.map(({ lines }) => [...lines]),
  );

  // zoekt doesn't merge chunks whose lines merely touch, but they're displayed
  // as one block. Highlight runs of such chunks together, so that constructs
  // crossing chunk boundaries, like block comments, are highlighted correctly.
  const runsByFile = files.map(({ chunks, language }) => {
    const lang = toHighlightsLanguage(language);
    if (lang === "text" || !isSupportedLanguage(lang)) {
      return [];
    }
    const runs: Array<{ lang: Lang; chunkIndexes: Array<number> }> = [];
    const byLineNumber = chunks
      .map((_, i) => i)
      .sort((a, b) => chunks[a].startLineNumber - chunks[b].startLineNumber);
    for (const i of byLineNumber) {
      const previous = chunks[runs.at(-1)?.chunkIndexes.at(-1) ?? -1];
      if (
        previous &&
        previous.startLineNumber + previous.lines.length ===
          chunks[i].startLineNumber
      ) {
        runs.at(-1)!.chunkIndexes.push(i);
      } else {
        runs.push({ lang, chunkIndexes: [i] });
      }
    }
    return runs;
  });

  // Highlight every file's first run before any file's second, and so on, so
  // that if the budget runs out, what remains plain is what's least likely to
  // be on screen.
  let budget = tokenBudget;
  const maxRuns = Math.max(0, ...runsByFile.map((runs) => runs.length));
  for (let r = 0; r < maxRuns && budget > 0; r++) {
    runsByFile.forEach((runs, f) => {
      if (r >= runs.length || budget <= 0) {
        return;
      }
      const { lang, chunkIndexes } = runs[r];
      const { chunks } = files[f];
      const { lines, tokens } = highlightLines(
        chunkIndexes.flatMap((i) => chunks[i].lines),
        lang,
        budget,
      );
      budget -= tokens;
      let offset = 0;
      for (const i of chunkIndexes) {
        highlighted[f][i] = lines.slice(
          offset,
          (offset += chunks[i].lines.length),
        );
      }
    });
  }

  return highlighted;
};
