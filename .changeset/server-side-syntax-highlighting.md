---
"neogrok": minor
---

Replace shiki with [`@pierre/highlights`](https://diffs.com/highlights), and move syntax highlighting from the browser to the server. In summary:

- Highlighting is now faster by about two orders of magnitude.
- Search results arrive already highlighted, so the browser no longer downloads large syntax highlighter grammars or spends time highlighting code itself, and highlighting no longer waits for code to scroll into view.
- To bound response times in the single-threaded server, large responses will not be fully highlighted. We stop after 200,000 "tokens" of highlight output. A token is a single run of one or more characters with the same styling in `@pierre/highlights`' output.
- Highlighting is visually similar, except bracket and delimiter punctuation is no longer colored.
- The set of highlighted languages changes. These languages are no longer highlighted: Closure Templates, Jison, and Polar. These languages are now highlighted: AutoHotkey, Chapel, CUDA, edn, Gradle, Mustache, NSIS, Org, RBS, Smithy, SVG, VBA, VBScript, and XSLT.
