// A line's syntax highlights travel from the server as one string rather than
// as an array of tokens, which is several times smaller and faster to
// serialize and parse. Each token is one character naming its style class,
// followed by its length in UTF-16 code units as a varint of base-32 digits,
// least significant first. Each digit character adds 32 to its value when
// another digit follows. Every character is JSON-safe and one byte of UTF-8.
const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const alphabetCodes = Uint8Array.from(alphabet, (c) => c.charCodeAt(0));
const alphabetValues = new Uint8Array(128);
alphabetCodes.forEach((code, value) => {
  alphabetValues[code] = value;
});

export const maxStyleClasses = alphabet.length;

/**
 * Writes a token's encoding into `out` at `offset`, returning the offset after
 * it. `out` needs room for up to 8 bytes.
 */
export const encodeHighlightToken = (
  out: Uint8Array,
  offset: number,
  length: number,
  styleClass: number,
): number => {
  out[offset++] = alphabetCodes[styleClass];
  while (length >= 32) {
    out[offset++] = alphabetCodes[32 | (length & 31)];
    length >>>= 5;
  }
  out[offset++] = alphabetCodes[length];
  return offset;
};

export const decodeHighlights = (
  encoded: string,
): Array<readonly [length: number, styleClass: number]> => {
  const tokens: Array<readonly [number, number]> = [];
  let i = 0;
  while (i < encoded.length) {
    const styleClass = alphabetValues[encoded.charCodeAt(i++)];
    let length = 0;
    let shift = 0;
    let value;
    do {
      value = alphabetValues[encoded.charCodeAt(i++)];
      length |= (value & 31) << shift;
      shift += 5;
    } while (value >= 32);
    tokens.push([length, styleClass]);
  }
  return tokens;
};
