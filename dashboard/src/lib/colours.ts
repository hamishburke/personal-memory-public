/** One colour per app, wherever its facts are drawn. Never pink: pink means something needs the owner. */
const KNOWN: Record<string, string> = { You: '#ffffff', ChatGPT: '#7cc8ff', Claude: '#ff9a62', 'Claude Code': '#ffd84d' };
const SPARE = ['#b9a2ff', '#b6e84a', '#4fdcc4', '#d9b48a'];
/** For parts of a whole that aren't apps, such as folders or chart slices. */
const PARTS = ['#7c6ff2', '#a5d93a', '#17a3a5', '#e8a628', '#5b9bd8', '#b98a5e'];
export const partColour = (i: number) => PARTS[i % PARTS.length]!;

/** Apps this doesn't know take the spare colours in name order, so they don't change with activity. */
export function appColours(names: string[]) {
  const colours = new Map<string, string>();
  let next = 0;
  for (const name of [...new Set(names)].sort()) colours.set(name, Object.hasOwn(KNOWN, name) ? KNOWN[name]! : SPARE[next++ % SPARE.length]!);
  return colours;
}
