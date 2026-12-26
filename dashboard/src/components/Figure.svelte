<script lang="ts">
  let { label, value, onclick, alert = false }: { label: string; value: string; onclick: () => void; alert?: boolean } = $props();
  const parts = $derived(value.split(' '));
</script>
<button class="figure" class:on-pink={alert} {onclick}>
  <span>{label}</span><span class="value">
    {parts[0]}{#if parts[1]} <small>{parts[1]}</small>{/if}
  </span>
</button>
