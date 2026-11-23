<script lang="ts">
  // FIXME extra whitespace around inline lucide icons during SSR:
  // https://github.com/lucide-icons/lucide/pull/1707#issuecomment-1894976168
  import ChevronRight from "lucide-svelte/icons/chevron-right";
  import Link from "#lib/link.svelte";
  import type { ResultFile } from "#lib/server/search-api.js";
  import RenderedContent from "./rendered-content.svelte";

  type Props = {
    file: ResultFile;
    rank: number;
  };

  let { file, rank }: Props = $props();

  let metadata = $derived([
    `${file.matchCount} ${file.matchCount === 1 ? "match" : "matches"}`,
    // I don't like every result just yelling HEAD, it's not particularly useful
    // information.
    ...(file.branches.length > 1 || file.branches[0] !== "HEAD"
      ? [file.branches.join(", ")]
      : []),
    file.language || "Text",
    `№${rank}`,
  ]);
</script>

<h2
  class="px-2 py-1 text-sm sticky top-0 flex flex-wrap bg-slate-100 dark:bg-slate-800 whitespace-pre-wrap [overflow-wrap:anywhere]"
>
  <!-- ideally we could hyperlink the repository but there is no such
       URL in search results - either we do dumb stuff to the file template URL
       or we make a separate /list API request for each repo -->
  <span
    ><span>{file.repository}</span><span
      ><ChevronRight class="inline" size={16} /></span
    >{#if file.fileUrl}<Link to={file.fileUrl}>
        <RenderedContent content={file.fileName} highlights={null} /></Link
      >{:else}<RenderedContent
        content={file.fileName}
        highlights={null}
      />{/if}</span
  >
  <span class="ml-auto">{metadata.join(" | ")}</span>
</h2>
