// The reel, in seconds. `find` names something in the real page, by its text or a selector.
const row = (text) => `.waiting li:has-text(${text})`;
export const LENGTH = 13.4;
// The page's own motion and messages run this much faster than in real use.
export const PACE = 1.6;
// The end dissolves into the first frame over this long, so the film loops without a jump.
export const FOLD = 0.4;
export const captions = [
  [0.1, 1.75, 'Your AI apps suggest. You decide.'],
  [1.75, 3.15, 'Approved facts join your memory'],
  [3.15, 5.8, 'Not quite right? Fix the wording'],
  [5.8, 7.6, 'See when something stops arriving'],
  [7.6, 9.8, 'Find any fact, and why it’s there'],
  [9.8, 11.4, 'Look back at your steps and sleep'],
  [11.4, 13.4, 'Connect another app when you like'],
];
// [time, scale, what to centre on]
export const camera = [
  [0, 1], [0.3, 1], [0.9, 1.15, row('Works from home')], [1.3, 1.15, row('Works from home')],
  [1.85, 1.42, '.field li:nth-child(2)'], [2.75, 1.42, '.field li:nth-child(2)'],
  [3.35, 1.15, row('trains')], [5.2, 1.15, row('trains')], [5.9, 1.15, row('Sleep')], [6.7, 1.15, row('Sleep')], [7.2, 1], [8.0, 1],
  [8.4, 1.15, '.slab input'], [8.8, 1.15, '.slab input'], [9.2, 1.15, '.facts > aside'], [9.6, 1.15, '.facts > aside'], [9.9, 1],
  [13.4, 1],
];
// [time arrives, what it points at]. It leaves for the next target when needed.
export const cursor = [
  [0.2, null, 1180, 700], [0.95, row('Works from home') + ' button.primary'], [1.25, row('Works from home') + ' button.primary'], [1.8, null, 1000, 560], [2.9, null, 1000, 560],
  [3.5, row('trains') + ' button:has-text(Edit)'], [3.65, row('trains') + ' button:has-text(Edit)'], [3.95, row('trains') + ' textarea'], [4.65, row('trains') + ' textarea'], [5.0, row('trains') + ' button.primary'], [5.25, row('trains') + ' button.primary'],
  [6.35, row('Sleep') + ' button'], [6.6, row('Sleep') + ' button'], [7.1, null, 760, 400],
  [7.6, '.tabs a:has-text(Facts)'], [7.8, '.tabs a:has-text(Facts)'], [8.15, '.slab input'], [8.65, '.slab input'], [8.9, 'tbody tr:nth-child(1) button'], [9.5, 'tbody tr:nth-child(1) button'],
  [9.8, '.tabs a:has-text(Health)'], [9.95, '.tabs a:has-text(Health)'], [10.5, null, 1000, 600], [11.0, null, 1000, 600],
  [11.4, '.tabs a:has-text(Connections)'], [11.55, '.tabs a:has-text(Connections)'], [12.1, 'button:has-text(Copy address)'], [13.4, 'button:has-text(Copy address)'],
];
export const actions = [
  [1.1, 'click', row('Works from home') + ' button.primary'],
  [3.6, 'click', row('trains') + ' button:has-text(Edit)'],
  [3.9, 'type', row('trains') + ' textarea', 'Prefers the train when it’s cheaper', 0.75],
  [5.1, 'click', row('trains') + ' button.primary'],
  [6.45, 'click', row('Sleep') + ' button', '/film/sleep-arrives'],
  [7.7, 'click', '.tabs a:has-text(Facts)'],
  [8.25, 'type', '.slab input', 'japan', 0.3],
  [9.0, 'click', 'tbody tr:nth-child(1) button'],
  [9.88, 'click', '.tabs a:has-text(Health)'],
  [11.48, 'click', '.tabs a:has-text(Connections)'],
  [12.2, 'click', 'button:has-text(Copy address)'],
];
