---
"neogrok": minor
---

Rewrite Zoekt URL template evaluation to parse templates properly instead of
matching them with a regex. This fixes broken cgit and Bitbucket Server URL
templates, and more subtle problems in many other situations. Templates using
features of Go's `text/template` beyond what Zoekt currently generates (and thus
beyond what we support) now render no link rather than a broken one.
