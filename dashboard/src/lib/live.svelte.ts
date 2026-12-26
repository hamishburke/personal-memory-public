/** Something fetched that stays on the page while a newer copy loads, so refreshing never blanks it. */
export function live<T>(fetcher: (again: boolean) => Promise<T>) {
  let value = $state.raw<T>(), error = $state(''), busy = $state(false), at = -1, ticket = 0;
  async function load(revision: number, again = false) {
    if (at === revision && !again) return;
    at = revision;
    const mine = ++ticket;
    busy = true;
    try { const next = await fetcher(again || revision > 1); if (mine === ticket) { value = next; error = ''; } }
    catch (e) { if (mine === ticket) { value = undefined; error = e instanceof Error ? e.message : 'Unavailable.'; } }
    finally { if (mine === ticket) busy = false; }
  }
  return { load, get value() { return value; }, get error() { return error; }, get busy() { return busy; } };
}
