<script lang="ts">
  import type { Snippet } from 'svelte';
  let { columns, children }: { columns: number; children: Snippet } = $props();
</script>
<tr class="detail"><td colspan={columns}>{@render children()}</td></tr>
