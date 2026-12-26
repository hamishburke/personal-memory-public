<script lang="ts">
  import type { Snippet } from 'svelte';
  import Empty from './Empty.svelte';
  let { headers, numeric = [], optional = [], loading = false, rows: expected = 4, empty, children }: {
    headers: string[]; numeric?: number[]; optional?: number[]; loading?: boolean; rows?: number; empty?: string; children: Snippet;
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
      {#if loading}
        {#each { length: expected } as _, r}
          <tr aria-hidden="true">{#each headers as _, i}<td class:num={numeric.includes(i)} class:optional={optional.includes(i)}><span class="bone" style:width={i ? '64px' : `${[62, 48, 70, 55][r % 4]}%`}></span></td>{/each}</tr>
        {/each}
      {:else if empty}
        <tr><td colspan={headers.length}><Empty text={empty} /></td></tr>
      {:else}
        {@render children()}
      {/if}
    </tbody>
  </table>
</div>
