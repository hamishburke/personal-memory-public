<script lang="ts">
  import type { Snippet } from 'svelte';
  import Empty from './Empty.svelte';
  import Skeleton from './Skeleton.svelte';
  let { headers, numeric = [], optional = [], loading = false, empty, children }: {
    headers: string[]; numeric?: number[]; optional?: number[]; loading?: boolean; empty?: string; children: Snippet;
  } = $props();

  // Delegate blank cell space to the row's native, keyboard-accessible control.
  function rows(body: HTMLTableSectionElement) {
    function click(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element) || target.closest('button,a,input,select') || window.getSelection()?.toString()) return;
      target.closest('tr')?.querySelector<HTMLElement>('[data-row]')?.click();
    }
    body.addEventListener('click', click);
    return { destroy: () => body.removeEventListener('click', click) };
  }
</script>
<div class="scroll">
  <table>
    <thead><tr>
      {#each headers as header, i}<th class:num={numeric.includes(i)} class:optional={optional.includes(i)}>{header}</th>{/each}
    </tr></thead>
    <tbody use:rows>
      {#if loading || empty}
        <tr><td colspan={headers.length}>
          {#if loading}<Skeleton />{:else if empty}<Empty text={empty} />{/if}
        </td></tr>
      {:else}
        {@render children()}
      {/if}
    </tbody>
  </table>
</div>
