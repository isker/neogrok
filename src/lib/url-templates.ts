// CommitURLTemplate and FileURLTemplate used to be simple. No longer:
// https://github.com/sourcegraph/zoekt/commit/5687809315075882a8e7413bdb17b042f3394c02
//
// They are Go text/template templates. Zoekt generates them in
// `setTemplates` (gitindex/index.go), and admins can also write their own.
// Rather than implementing text/template, we support the subset that those
// templates use: literal text, `{{.Version}}`, `{{.Path}}`, and
// `{{URLJoinPath ...}}` whose arguments are string literals or variables.
// Whitespace and trim markers (`{{-`, `-}}`) are allowed inside actions, as
// in Go. Templates using anything else are unsupported and evaluate to
// undefined, so that callers render no link instead of a broken one.

type VariableName = "Version" | "Path";
type Variables = { readonly [name in VariableName]?: string };

type Arg =
  | { kind: "string"; value: string }
  | { kind: "variable"; name: VariableName };

type Node =
  | { kind: "text"; text: string }
  | { kind: "variable"; name: VariableName }
  | { kind: "urlJoinPath"; base: Arg; elems: ReadonlyArray<Arg> };

type Token =
  | { kind: "string"; value: string }
  | { kind: "field"; name: string }
  | { kind: "identifier"; name: string };

const isSpace = (c: string | undefined) =>
  c === " " || c === "\t" || c === "\r" || c === "\n";

const isVariableName = (name: string): name is VariableName =>
  name === "Version" || name === "Path";

const utf8Decoder = new TextDecoder();

const simpleEscapes: Record<string, string> = {
  a: "\x07",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
  "\\": "\\",
  '"': '"',
};

// These are sticky, so that they match exactly at lastIndex without slicing.
const plainRun = /[^"\\\n]+/y;
const numericEscape =
  /x(?<hex>[\da-fA-F]{2})|(?<octal>[0-7]{3})|u(?<u4>[\da-fA-F]{4})|U(?<u8>[\da-fA-F]{8})/y;

// Parses a Go interpreted string literal starting at `start`, which must be a
// double quote. Zoekt produces these with https://pkg.go.dev/strconv#Quote,
// whose escapes are a superset of JSON's. Go strings are byte sequences, and
// `\x` and octal escapes denote bytes rather than code points: strconv.Quote
// uses them for bytes that are not valid UTF-8 on their own. So we collect
// consecutive byte escapes and UTF-8 decode them together.
const parseGoString = (
  s: string,
  start: number,
): { value: string; end: number } | undefined => {
  let value = "";
  let bytes: Array<number> = [];
  const flushBytes = () => {
    if (bytes.length > 0) {
      value += utf8Decoder.decode(Uint8Array.from(bytes));
      bytes = [];
    }
  };

  let i = start + 1;
  while (i < s.length) {
    plainRun.lastIndex = i;
    if (plainRun.test(s)) {
      flushBytes();
      value += s.slice(i, plainRun.lastIndex);
      i = plainRun.lastIndex;
      continue;
    }

    const c = s[i];
    if (c === '"') {
      flushBytes();
      return { value, end: i + 1 };
    } else if (c === "\n") {
      return undefined;
    }

    const escape = s[i + 1];
    if (escape === undefined) {
      return undefined;
    } else if (escape in simpleEscapes) {
      flushBytes();
      value += simpleEscapes[escape];
      i += 2;
      continue;
    }

    numericEscape.lastIndex = i + 1;
    const match = numericEscape.exec(s);
    if (!match?.groups) {
      return undefined;
    }
    const { hex, octal, u4, u8 } = match.groups;
    if (u4 === undefined && u8 === undefined) {
      const byte = hex === undefined ? parseInt(octal, 8) : parseInt(hex, 16);
      if (byte > 0xff) {
        return undefined;
      }
      bytes.push(byte);
    } else {
      const codePoint = parseInt(u4 ?? u8, 16);
      if (
        codePoint > 0x10ffff ||
        (codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        return undefined;
      }
      flushBytes();
      value += String.fromCodePoint(codePoint);
    }
    i = numericEscape.lastIndex;
  }
  return undefined;
};

const identifier = /(?<dot>\.?)(?<name>[A-Za-z_]\w*)/y;

// Lexes the inside of an action starting at `start`, just past the `{{` and
// any left trim marker. Returns the tokens and where the text after the
// action begins.
const lexAction = (
  template: string,
  start: number,
): { tokens: Array<Token>; end: number; trimRight: boolean } | undefined => {
  const tokens: Array<Token> = [];
  let i = start;
  let precededBySpace = true;
  while (i < template.length) {
    if (isSpace(template[i])) {
      i++;
      precededBySpace = true;
      continue;
    }

    if (template.startsWith("}}", i)) {
      return { tokens, end: i + 2, trimRight: false };
    } else if (precededBySpace && template.startsWith("-}}", i)) {
      return { tokens, end: i + 3, trimRight: true };
    } else if (!precededBySpace) {
      // Go requires spaces between arguments; e.g. `.Path.Version` is one
      // chained field, not two variables.
      return undefined;
    } else if (template[i] === '"') {
      const parsed = parseGoString(template, i);
      if (!parsed) {
        return undefined;
      }
      tokens.push({ kind: "string", value: parsed.value });
      i = parsed.end;
    } else if (template[i] === "`") {
      const close = template.indexOf("`", i + 1);
      if (close === -1) {
        return undefined;
      }
      // Go discards carriage returns from raw strings.
      tokens.push({
        kind: "string",
        value: template.slice(i + 1, close).replaceAll("\r", ""),
      });
      i = close + 1;
    } else {
      identifier.lastIndex = i;
      const match = identifier.exec(template);
      if (!match?.groups) {
        return undefined;
      }
      const { dot, name } = match.groups;
      tokens.push(dot ? { kind: "field", name } : { kind: "identifier", name });
      i = identifier.lastIndex;
    }
    precededBySpace = false;
  }
  return undefined;
};

const toArg = (token: Token): Arg | undefined => {
  if (token.kind === "string") {
    return token;
  } else if (token.kind === "field" && isVariableName(token.name)) {
    return { kind: "variable", name: token.name };
  } else {
    return undefined;
  }
};

const toNode = (tokens: ReadonlyArray<Token>): Node | undefined => {
  const [first, ...rest] = tokens;
  if (first?.kind === "field" && rest.length === 0) {
    return isVariableName(first.name)
      ? { kind: "variable", name: first.name }
      : undefined;
  } else if (first?.kind === "identifier" && first.name === "URLJoinPath") {
    const args = rest.map(toArg);
    const [base, ...elems] = args;
    if (base === undefined || args.some((a) => a === undefined)) {
      return undefined;
    }
    return { kind: "urlJoinPath", base, elems: elems as Array<Arg> };
  } else {
    return undefined;
  }
};

const parse = (template: string): Array<Node> | undefined => {
  const nodes: Array<Node> = [];
  let i = 0;
  let trimLeft = false;
  while (i <= template.length) {
    const open = template.indexOf("{{", i);
    let text = template.slice(i, open === -1 ? undefined : open);
    if (trimLeft) {
      // Go trims only these, unlike String.prototype.trim.
      text = text.replace(/^[ \t\r\n]+/, "");
    }
    if (open === -1) {
      if (text) {
        nodes.push({ kind: "text", text });
      }
      return nodes;
    }

    let actionStart = open + 2;
    if (template[actionStart] === "-" && isSpace(template[actionStart + 1])) {
      text = text.replace(/[ \t\r\n]+$/, "");
      actionStart += 2;
    }
    if (text) {
      nodes.push({ kind: "text", text });
    }

    const action = lexAction(template, actionStart);
    const node = action && toNode(action.tokens);
    if (!action || !node) {
      return undefined;
    }
    nodes.push(node);
    i = action.end;
    trimLeft = action.trimRight;
  }
  return nodes;
};

const encodePathSegments = (value: string) =>
  value.split("/").map(encodeURIComponent).join("/");

// Mirrors https://pkg.go.dev/net/url#JoinPath: the elements are joined onto
// the base URL's path and the result is cleaned like
// https://pkg.go.dev/path#Join, so that e.g. a trailing slash on the base
// does not produce `//`.
const urlJoinPath = (base: string, elems: ReadonlyArray<string>): string => {
  const { origin, path, rest } =
    /^(?<origin>(?:[a-zA-Z][a-zA-Z\d+.-]*:)?(?:\/\/[^/?#]*)?)(?<path>[^?#]*)(?<rest>.*)$/s.exec(
      base,
    )!.groups!;

  const segments: Array<string> = [];
  for (const segment of [path, ...elems].join("/").split("/")) {
    if (segment === "..") {
      segments.pop();
    } else if (segment !== "" && segment !== ".") {
      segments.push(segment);
    }
  }

  const leading = origin.includes("//") || path.startsWith("/") ? "/" : "";
  const trailing =
    segments.length > 0 && (elems.at(-1) ?? path).endsWith("/") ? "/" : "";
  return `${origin}${leading}${segments.join("/")}${trailing}${rest}`;
};

const evaluate = (
  template: string,
  variables: Variables,
): string | undefined => {
  const nodes = parse(template);
  if (!nodes) {
    return undefined;
  }

  // Templates predating URLJoinPath were written to receive raw values, and
  // we cannot know where in the URL their variables appear, so we apply no
  // encoding to them.
  const legacy = !nodes.some((n) => n.kind === "urlJoinPath");

  let url = "";
  for (const node of nodes) {
    if (node.kind === "text") {
      url += node.text;
    } else if (node.kind === "variable") {
      const value = variables[node.name];
      if (value === undefined) {
        return undefined;
      } else if (legacy) {
        url += value;
      } else if (/[?#]/.test(url)) {
        // Zoekt puts variables outside of URLJoinPath in the query string,
        // e.g. Bitbucket Server's `?at={{.Version}}`.
        url += encodeURIComponent(value);
      } else {
        url += encodePathSegments(value);
      }
    } else {
      const args: Array<string> = [];
      for (const arg of [node.base, ...node.elems]) {
        if (arg.kind === "string") {
          // Go's url.JoinPath treats literal elements as already escaped
          // path text, so they are used verbatim.
          args.push(arg.value);
        } else {
          const value = variables[arg.name];
          if (value === undefined) {
            return undefined;
          }
          args.push(arg === node.base ? value : encodePathSegments(value));
        }
      }
      const [base, ...elems] = args;
      url += urlJoinPath(base, elems);
    }
  }
  return url;
};

export const evaluateFileUrlTemplate = (
  template: string,
  // Callers derive this from a repository's branches, which may be empty.
  version: string | undefined,
  path: string,
): string | undefined =>
  version === undefined
    ? undefined
    : evaluate(template, { Version: version, Path: path });

export const evaluateCommitUrlTemplate = (
  template: string,
  version: string,
): string | undefined => evaluate(template, { Version: version });
