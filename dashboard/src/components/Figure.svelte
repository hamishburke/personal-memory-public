<script lang="ts">
  let { label, value, onclick }: { label: string; value: string; onclick: () => void } = $props();
  const parts = $derived(value.split(' '));
</script>
<button class="figure" {onclick}>
  <span>{label}</span><span class="mono" class:quiet={value === '0' || value === 'Unavailable'}>
    {parts[0]}{#if parts[1]} <small>{parts[1]}</small>{/if}
  </span>
</button>
