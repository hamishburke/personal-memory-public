<script lang="ts">
  import { importPrompt } from '../../../src/mcp/import';
  import { local } from '../lib/settings';
  import { app, copyText } from '../lib/store.svelte';
  const KEY = 'pm-first-steps';
  const REPO = 'https://github.com/hamishburke/personal-memory-public/blob/main/';
  const hosted = $derived(app.summary?.outputs.HostedMcpUrl);
  const address = $derived(hosted ?? app.summary?.outputs.McpUrl ?? '');
  let done = $state<string[]>(read());
  function read(): string[] {
    try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
  }
  function finish(id: string) {
    if (!done.includes(id)) done = [...done, id];
    try { localStorage.setItem(KEY, JSON.stringify(done)); } catch {}
  }
  async function copy(id: string, value: string, label: string) {
    app.notice = await copyText(value, label);
    if (app.notice.endsWith('copied.')) finish(id);
  }
  const steps = $derived(local ? [
    { id: 'first', title: 'Start with an example', action: 'Copy an example', href: undefined,
      text: 'Paste this into the app you added Personal Memory to. Its suggestion shows up here, and nothing can use it until you approve it.',
      run: () => copy('first', 'Use Personal Memory to suggest remembering that I prefer aisle seats.', 'Example') },
    { id: 'import', title: 'Bring over what it already knows', action: 'Copy import prompt', href: undefined,
      text: 'Optional. This prompt asks the app for everything it remembers about you. That can include sensitive history, so check its preview before you let it send. Even rejected suggestions stay in the history.',
      run: () => copy('import', importPrompt, 'Import prompt') },
  ] : [
    { id: 'connect', title: 'Connect an app', action: 'Copy address',
      text: hosted ? 'Add this address to Claude, ChatGPT, Claude Code, Codex, Cursor or another app that signs in to MCP servers. Apps that take a key use the key address under Connections. The app can read and suggest. It can’t approve.'
        : 'Add this address to Claude Code, Codex, Gemini CLI or any other app that supports MCP, with its own key. The app can read and suggest. It can’t approve.',
      run: address ? () => copy('connect', address, 'Address') : null },
    { id: 'import', title: 'Bring over what it already knows', action: 'Copy import prompt',
      text: 'This prompt asks the app for everything it remembers about you. That can include sensitive history, so check its preview before you let it send. Even rejected suggestions stay in the history.',
      run: () => copy('import', importPrompt, 'Import prompt') },
    { id: 'health', title: 'Send data from your phone', action: 'Open the guide', href: REPO + 'docs/phones.md',
      text: 'Optional. Apple Health on iPhone, Health Connect on Android, notes and links from the share sheet, or a notes folder.' },
    { id: 'source', title: 'Bring in something of your own', action: 'Copy prompt',
      text: 'Optional. Paste this to your coding assistant, and tell it what you want to keep.',
      run: () => copy('source', 'Use the add-source skill in my Personal Memory repo (.claude/skills/add-source/SKILL.md). Ask me what I want to keep, and show me a dry run before you save or deploy anything.', 'Prompt') },
  ]);
</script>
<ol class="waiting">
  {#each steps as s (s.id)}
    {@const finished = done.includes(s.id)}
    <li class:done={finished} class:on-pink={!finished}>
      <div class="what"><h2>{s.title}</h2><p>{s.text}</p></div>
      <div class="controls">
        {#if finished}<span class="ok">Done</span>
        {:else if s.href}<button class="primary" onclick={() => { finish(s.id); window.open(s.href, '_blank', 'noopener'); }}>{s.action}</button>
        {:else}<button class="primary" disabled={!s.run} onclick={() => s.run?.()}>{s.action}</button>{/if}
      </div>
    </li>
  {/each}
</ol>
