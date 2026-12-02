<script lang="ts">
  import Link from "#lib/link.svelte";
  import type { Repository } from "#lib/server/zoekt-list-repositories.js";
  import { evaluateCommitUrlTemplate } from "#lib/url-templates.js";

  type Props = {
    branches: Repository["branches"];
    commitUrlTemplate: string | undefined;
  };

  let { branches, commitUrlTemplate }: Props = $props();

  // Abbreviate git hashes. Helps make the very wide table a bit narrower.
  const abbreviateVersion = (v: string) =>
    /^[a-z0-9]{40}$/.test(v) ? v.slice(0, 8) : v;
</script>

{#each branches as { name: branchName, version }}
  {@const commitUrl =
    commitUrlTemplate && evaluateCommitUrlTemplate(commitUrlTemplate, version)}
  {branchName}@<span class="font-mono">
    {#if commitUrl}
      <Link to={commitUrl}>{abbreviateVersion(version)}</Link>
    {:else}
      {abbreviateVersion(version)}
    {/if}
  </span>
{:else}
  n/a
{/each}
