<script lang="ts">
  import Icon from './Icon.svelte';
  let { word, onclick, title, secondary = false }: { word: string; onclick: () => void; title?: string; secondary?: boolean } = $props();
  const state = $derived(word.toLowerCase());
</script>
<button class="chip" tabindex={secondary ? -1 : 0} data-step={secondary || undefined} {onclick} {title} class:ok={['active','connected','enabled'].includes(state)}
  class:warn={['proposed','medium','pending','disabled'].includes(state)}
  class:bad={['high','critical','error','failed'].includes(state)}>
  <Icon name="mark" />{word}
</button>
