// One Tab stop per group; arrows move between equivalent controls, Tab exits.
export function arrows(group: Element) {
  function key(event: Event) {
    if (!(event instanceof KeyboardEvent) || event.altKey || event.ctrlKey || event.metaKey) return;
    const items = Array.from(group.querySelectorAll<HTMLElement | SVGElement>('[data-step]'));
    const current = items.findIndex(item => item === event.target);
    if (current < 0) return;
    const next = { ArrowRight: current + 1, ArrowDown: current + 1, ArrowLeft: current - 1,
      ArrowUp: current - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next == null) return;
    event.preventDefault();
    items[(next + items.length) % items.length]?.focus();
  }
  group.addEventListener('keydown', key);
  return { destroy: () => group.removeEventListener('keydown', key) };
}
