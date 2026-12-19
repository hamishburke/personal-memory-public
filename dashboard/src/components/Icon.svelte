<script lang="ts">
  const paths = {
    overview: 'M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z',
    facts: 'M2 3h12M2 8h12M2 13h8',
    lambda: 'M3 2h3l5 12h3M3 14l4-9',
    storage: 'M2 4a6 2 0 1 0 12 0 6 2 0 1 0-12 0v8a6 2 0 0 0 12 0V4M2 8a6 2 0 0 0 12 0',
    query: 'M2 4l4 4-4 4M8 12h6',
    security: 'M8 1l6 2v4q0 5-6 8-6-3-6-8V3zM5 7l2 2 4-4',
    refresh: 'M14 7a6 6 0 1 0-1 5M14 2v5H9',
    check: 'M2 8l4 4 8-8',
    close: 'M4 4l8 8M12 4l-8 8',
    right: 'M6 3l5 5-5 5',
    down: 'M3 6l5 5 5-5',
    link: 'M4 12L12 4M5 4h7v7',
    mark: 'M8 3a5 5 0 1 1 0 10A5 5 0 0 1 8 3Z'
  };
  let { name }: { name: keyof typeof paths } = $props();
</script>
<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
  <path d={paths[name]} />
</svg>