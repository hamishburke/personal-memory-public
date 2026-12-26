<script lang="ts">
  import { app, copyText } from '../lib/store.svelte';
  const local = $derived(app.summary?.local);
  const settings = $derived(JSON.stringify({ mcpServers: { 'personal-memory': { command: 'node', args: [local?.serverPath ?? ''], env: { PM_DATA_DIR: local?.folder ?? '', PM_CALLER: 'my-other-app' } } } }, null, 2));
  const copy = (value: string, label: string) => copyText(value, label).then(message => app.notice = message);
</script>
<div class="inputs">
  <section class="card reach">
    <h3>Your memory folder</h3>
    <p class="muted">Everything is stored here. “Open Personal Memory” in this folder opens this dashboard, so keep the folder private.</p>
    <p class="mono address">{local?.folder}</p>
    <button onclick={() => copy(local!.folder, 'Folder')}>Copy folder</button>
  </section>
  {#if local?.serverPath}
    <section class="card reach">
      <h3>Share it with another app</h3>
      <p class="muted">For apps on this computer that let you edit their MCP settings. You need Node.js 22 or newer. Change <code>my-other-app</code> to the app’s name, so you can see what it suggested.</p>
      <button class="primary" onclick={() => copy(settings, 'Settings')}>Copy settings</button>
    </section>
  {/if}
</div>
