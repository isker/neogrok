import { describe, it, expect } from "vitest";
import {
  evaluateFileUrlTemplate,
  evaluateCommitUrlTemplate,
} from "./url-templates";

const sha = "5be7ca73b898bf17a08e607918accfdeafe1e0bc";

describe("evaluateFileUrlTemplate", () => {
  it("evaluates old templates", () => {
    expect(
      evaluateFileUrlTemplate(
        "https://github.com/hanwen/go-fuse/blob/{{.Version}}/{{.Path}}",
        "notify",
        "genversion.sh",
      ),
    ).toEqual("https://github.com/hanwen/go-fuse/blob/notify/genversion.sh");
    expect(
      evaluateFileUrlTemplate(
        "https://svn.future/r/{{.Version}}/nopath",
        "12345",
        "ignored",
      ),
    ).toEqual("https://svn.future/r/12345/nopath");
    expect(
      evaluateFileUrlTemplate(
        "https://github.com/hash/enjoyer/blob/{{.Version}}/{{.Path}}",
        "m^ster",
        "langs/a++/$$$/🚔/c#.md",
      ),
    ).toEqual(
      // We cannot confidently apply any URL encodings to an old-style template
      // because we do not know where in the URL the variables appear.
      "https://github.com/hash/enjoyer/blob/m^ster/langs/a++/$$$/🚔/c#.md",
    );
    expect(
      evaluateFileUrlTemplate(
        "https://h/blob/{{ .Version }}/{{.Path  }}",
        "main",
        "a.go",
      ),
    ).toEqual("https://h/blob/main/a.go");
  });

  it("does not interpret replacement patterns in variables", () => {
    expect(
      evaluateFileUrlTemplate("https://h/{{.Version}}/{{.Path}}", "$&", "$'"),
    ).toEqual("https://h/$&/$'");
  });

  it("evaluates new templates", () => {
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://github.com/hanwen/go-fuse/blob" .Version .Path}}',
        "notify",
        "genversion.sh",
      ),
    ).toEqual("https://github.com/hanwen/go-fuse/blob/notify/genversion.sh");
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://github.com/hash/enjoyer/blob" .Version .Path}}',
        "m^ster",
        "langs/a++/$$$/🚔/c#.md",
      ),
    ).toEqual(
      "https://github.com/hash/enjoyer/blob/m%5Ester/langs/a%2B%2B/%24%24%24/%F0%9F%9A%94/c%23.md",
    );
    expect(
      evaluateFileUrlTemplate(
        '{{ URLJoinPath    "https://github.com/hanwen/go-fuse/blob" .Version .Path  }}',
        "notify",
        "genversion.sh",
      ),
    ).toEqual("https://github.com/hanwen/go-fuse/blob/notify/genversion.sh");
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://svn.future/r" .Version "nopath"}}',
        "12345",
        "ignored",
      ),
    ).toEqual("https://svn.future/r/12345/nopath");
  });

  // The templates zoekt generates in setTemplates (gitindex/index.go).
  describe("zoekt's templates", () => {
    const base = "https://h.example/org/repo";

    it.each([
      [
        "gitiles",
        `{{URLJoinPath "${base}" "+" .Version .Path}}`,
        `${base}/+/${sha}/src/a.go`,
      ],
      [
        "github",
        `{{URLJoinPath "${base}" "blob" .Version .Path}}`,
        `${base}/blob/${sha}/src/a.go`,
      ],
      [
        "cgit",
        `{{URLJoinPath "${base}" "tree" .Path}}/?id={{.Version}}`,
        `${base}/tree/src/a.go/?id=${sha}`,
      ],
      [
        "gitweb",
        `${base};a=blob;f={{.Path}};hb={{.Version}}`,
        `${base};a=blob;f=src/a.go;hb=${sha}`,
      ],
      [
        "source.bazel.build",
        `${base}/%2B/{{.Version}}:{{.Path}}`,
        `${base}/%2B/${sha}:src/a.go`,
      ],
      [
        // Zoekt omits the /browse/ element Bitbucket Server expects; we
        // faithfully evaluate what it generates.
        "bitbucket-server",
        `{{URLJoinPath "${base}" .Path}}?at={{.Version}}`,
        `${base}/src/a.go?at=${sha}`,
      ],
      [
        "bitbucket-cloud",
        `{{URLJoinPath "${base}" "src" .Version .Path}}`,
        `${base}/src/${sha}/src/a.go`,
      ],
      [
        "azuredevops",
        `{{URLJoinPath "${base}"}}?path=/{{.Path}}&version=GC{{.Version}}&_a=contents`,
        `${base}?path=/src%2Fa.go&version=GC${sha}&_a=contents`,
      ],
      [
        "gitlab",
        `{{URLJoinPath "${base}" "-/blob" .Version .Path}}`,
        `${base}/-/blob/${sha}/src/a.go`,
      ],
      [
        "gitea",
        `{{URLJoinPath "${base}" "src/commit" .Version .Path}}?display=source`,
        `${base}/src/commit/${sha}/src/a.go?display=source`,
      ],
    ])("%s", (_, template, expected) => {
      expect(evaluateFileUrlTemplate(template, sha, "src/a.go")).toEqual(
        expected,
      );
    });
  });

  it("encodes variables after URLJoinPath as query components", () => {
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/r" .Path}}?at={{.Version}}',
        "refs/heads/main",
        "src/a b.go",
      ),
    ).toEqual("https://h/r/src/a%20b.go?at=refs%2Fheads%2Fmain");
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/r"}}?path=/{{.Path}}&version=GC{{.Version}}',
        "main",
        "a&b#c.go",
      ),
    ).toEqual("https://h/r?path=/a%26b%23c.go&version=GCmain");
  });

  it("encodes variables after URLJoinPath but before a query as path segments", () => {
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/r" "blob" .Version}}/{{.Path}}',
        "main",
        "src/a b.go",
      ),
    ).toEqual("https://h/r/blob/main/src/a%20b.go");
  });

  it("supports text before and between URLJoinPath blocks", () => {
    expect(
      evaluateFileUrlTemplate(
        'https://proxy/?u={{URLJoinPath "https://h/r" .Path}}&v={{.Version}}',
        "main",
        "a.go",
      ),
    ).toEqual("https://proxy/?u=https://h/r/a.go&v=main");
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/r" .Version}}#{{URLJoinPath "x" .Path}}',
        "main",
        "a.go",
      ),
    ).toEqual("https://h/r/main#x/a.go");
  });

  it("tolerates whitespace inside actions", () => {
    expect(
      evaluateFileUrlTemplate(
        '{{ URLJoinPath "https://h/r" .Path }}?at={{ .Version }}',
        "main",
        "a.go",
      ),
    ).toEqual("https://h/r/a.go?at=main");
    expect(
      evaluateFileUrlTemplate(
        '{{\tURLJoinPath\n"https://h/r"\t.Path\n}}',
        "main",
        "a.go",
      ),
    ).toEqual("https://h/r/a.go");
  });

  it("applies trim markers", () => {
    expect(
      evaluateFileUrlTemplate(
        '{{- URLJoinPath "https://h/r" .Path -}}  \n ?at={{.Version}}',
        "main",
        "a.go",
      ),
    ).toEqual("https://h/r/a.go?at=main");
    expect(
      evaluateFileUrlTemplate("https://h/r/  {{- .Path}}", "main", "a.go"),
    ).toEqual("https://h/r/a.go");
    // Go trims only ASCII spaces, tabs, and newlines.
    expect(
      evaluateFileUrlTemplate(
        "https://h/r/\u00a0{{- .Path -}}\v",
        "main",
        "a.go",
      ),
    ).toEqual("https://h/r/\u00a0a.go\v");
  });

  it("follows url.JoinPath's path cleaning", () => {
    expect(
      evaluateFileUrlTemplate(
        '{{ URLJoinPath "https://github.com/org/repo/blob/" .Version .Path}}',
        "main",
        "a.go",
      ),
    ).toEqual("https://github.com/org/repo/blob/main/a.go");
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/r" "./x//" .Version "../y"}}',
        "main",
        "ignored",
      ),
    ).toEqual("https://h/r/x/y");
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/r/" "dir/"}}',
        "main",
        "ignored",
      ),
    ).toEqual("https://h/r/dir/");
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h" .Path}}',
        "main",
        "a.go",
      ),
    ).toEqual("https://h/a.go");
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/r?q=1#f" .Path}}',
        "main",
        "a.go",
      ),
    ).toEqual("https://h/r/a.go?q=1#f");
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "rel/base" .Path}}',
        "main",
        "../../../a.go",
      ),
    ).toEqual("a.go");
  });

  it("decodes Go string literals", () => {
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/\\u00e9\\x41\\101\\U0001F694\\"\\\\" .Path}}',
        "main",
        "a.go",
      ),
    ).toEqual('https://h/éAA🚔"\\/a.go');
    // strconv.Quote escapes bytes that are not valid UTF-8 with \x.
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/\\xc3\\xa9" .Path}}',
        "main",
        "a.go",
      ),
    ).toEqual("https://h/é/a.go");
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/\\xc3\\xa9-\\303\\251\\u00e9\\xc3\\xa9" .Path}}',
        "main",
        "a.go",
      ),
    ).toEqual("https://h/é-ééé/a.go");
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/\\xff" .Path}}',
        "main",
        "a.go",
      ),
    ).toEqual("https://h/�/a.go");
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/a}}b" .Path}}',
        "main",
        "c.go",
      ),
    ).toEqual("https://h/a}}b/c.go");
    expect(
      evaluateFileUrlTemplate(
        "{{URLJoinPath `https://h/\\n` .Path}}",
        "main",
        "a.go",
      ),
    ).toEqual("https://h/\\n/a.go");
    expect(
      evaluateFileUrlTemplate(
        "{{URLJoinPath `https://h/\r\nr` .Path}}",
        "main",
        "a.go",
      ),
    ).toEqual("https://h/\nr/a.go");
  });

  it("returns undefined for unsupported or malformed templates", () => {
    for (const template of [
      "https://h/{{.LineNumber}}",
      "https://h/{{.Path | urlquery}}",
      "https://h/{{printf .Path}}",
      "https://h/{{/* comment */}}",
      "https://h/{{}}",
      "https://h/{{.Path",
      "{{URLJoinPath}}",
      '{{URLJoinPath "https://h" .Path "unterminated}}',
      '{{URLJoinPath "https://h/\\q" .Path}}',
      '{{URLJoinPath "https://h/\\xZZ" .Path}}',
      '{{URLJoinPath "https://h/\\uD800" .Path}}',
      '{{URLJoinPath "https://h" .Path .LineNumber}}',
      '{{URLJoinPath "https://h" .Version.Path}}',
      '{{URLJoinPath "https://h""x" .Path}}',
      '{{URLJoinPath"https://h" .Path}}',
      '{{URLJoinPath "https://h" .Path}}?at={{ .Version | html }}',
    ]) {
      expect(evaluateFileUrlTemplate(template, "main", "a.go")).toBeUndefined();
    }
  });

  it("returns undefined without a version", () => {
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/r" .Path}}?at={{.Version}}',
        undefined,
        "a.go",
      ),
    ).toBeUndefined();
    expect(
      evaluateFileUrlTemplate(
        '{{URLJoinPath "https://h/r" .Version .Path}}',
        undefined,
        "a.go",
      ),
    ).toBeUndefined();
  });
});

describe("evaluateCommitUrlTemplate", () => {
  it("evaluates old templates", () => {
    expect(
      evaluateCommitUrlTemplate(
        "https://github.com/hanwen/go-fuse/commit/{{.Version}}",
        "deadbeef",
      ),
    ).toEqual("https://github.com/hanwen/go-fuse/commit/deadbeef");
    expect(
      evaluateCommitUrlTemplate("https://svn.future/r/{{.Version}}", "12345"),
    ).toEqual("https://svn.future/r/12345");
    expect(
      evaluateCommitUrlTemplate(
        "https://github.com/hash/enjoyer/commit/{{.Version}}",
        "m^ster",
      ),
      // We cannot confidently apply any URL encodings to an old-style template
      // because we do not know where in the URL the variables appear.
    ).toEqual("https://github.com/hash/enjoyer/commit/m^ster");
  });

  it("evaluates new templates", () => {
    expect(
      evaluateCommitUrlTemplate(
        '{{URLJoinPath "https://github.com/hanwen/go-fuse/commit" .Version}}',
        "deadbeef",
      ),
    ).toEqual("https://github.com/hanwen/go-fuse/commit/deadbeef");
    expect(
      evaluateCommitUrlTemplate(
        '{{ URLJoinPath    "https://github.com/hanwen/go-fuse/commit" .Version   }}',
        "deadbeef",
      ),
    ).toEqual("https://github.com/hanwen/go-fuse/commit/deadbeef");
    expect(
      evaluateCommitUrlTemplate(
        '{{URLJoinPath "https://svn.future/r" .Version}}',
        "12345",
      ),
    ).toEqual("https://svn.future/r/12345");
    expect(
      evaluateCommitUrlTemplate(
        '{{URLJoinPath "https://github.com/hash/enjoyer/commit" .Version}}',
        "m^ster",
      ),
    ).toEqual("https://github.com/hash/enjoyer/commit/m%5Ester");
    expect(
      evaluateCommitUrlTemplate(
        '{{ URLJoinPath "https://github.com/org/repo/commit/" .Version}}',
        "deadbeef",
      ),
    ).toEqual("https://github.com/org/repo/commit/deadbeef");
  });

  // The templates zoekt generates in setTemplates (gitindex/index.go).
  describe("zoekt's templates", () => {
    const base = "https://h.example/org/repo";

    it.each([
      ["gitiles", `{{URLJoinPath "${base}" "+" .Version}}`, `${base}/+/${sha}`],
      [
        "github",
        `{{URLJoinPath "${base}" "commit" .Version}}`,
        `${base}/commit/${sha}`,
      ],
      [
        "cgit",
        `{{URLJoinPath "${base}" "commit"}}/?id={{.Version}}`,
        `${base}/commit/?id=${sha}`,
      ],
      [
        "gitweb",
        `${base};a=commit;h={{.Version}}`,
        `${base};a=commit;h=${sha}`,
      ],
      ["source.bazel.build", `${base}/%2B/{{.Version}}`, `${base}/%2B/${sha}`],
      [
        "bitbucket-server",
        `{{URLJoinPath "${base}" "commits" .Version}}`,
        `${base}/commits/${sha}`,
      ],
      [
        "bitbucket-cloud",
        `{{URLJoinPath "${base}" "commits" .Version}}`,
        `${base}/commits/${sha}`,
      ],
      [
        "azuredevops",
        `{{URLJoinPath "${base}" "commit" .Version}}`,
        `${base}/commit/${sha}`,
      ],
      [
        "gitlab",
        `{{URLJoinPath "${base}" "-/commit" .Version}}`,
        `${base}/-/commit/${sha}`,
      ],
      [
        "gitea",
        `{{URLJoinPath "${base}" "commit" .Version}}`,
        `${base}/commit/${sha}`,
      ],
    ])("%s", (_, template, expected) => {
      expect(evaluateCommitUrlTemplate(template, sha)).toEqual(expected);
    });
  });

  it("encodes variables after URLJoinPath as query components", () => {
    expect(
      evaluateCommitUrlTemplate(
        '{{URLJoinPath "https://h/r" "commit"}}/?id={{.Version}}',
        "refs/heads/a&b",
      ),
    ).toEqual("https://h/r/commit/?id=refs%2Fheads%2Fa%26b");
  });

  it("returns undefined for templates that reference the path", () => {
    expect(
      evaluateCommitUrlTemplate(
        '{{URLJoinPath "https://h/r" .Version .Path}}',
        "main",
      ),
    ).toBeUndefined();
    expect(
      evaluateCommitUrlTemplate("https://h/r/{{.Version}}/{{.Path}}", "main"),
    ).toBeUndefined();
  });

  it("returns undefined for unsupported templates", () => {
    expect(
      evaluateCommitUrlTemplate("https://h/{{.Version | urlquery}}", "main"),
    ).toBeUndefined();
  });
});
