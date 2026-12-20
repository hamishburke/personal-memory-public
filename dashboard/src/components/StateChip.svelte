<script lang="ts">
  let { word, onclick, title, secondary = false }: { word: string; onclick: () => void; title?: string; secondary?: boolean } = $props();
  const state = $derived(word.toLowerCase());
</script>
<button class="chip" tabindex={secondary ? -1 : 0} data-step={secondary || undefined} {onclick} {title} class:warn={['medium','pending','disabled','high','critical','error','failed'].includes(state)}>
  {word}
</button>
