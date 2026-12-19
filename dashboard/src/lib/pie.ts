// Unit circle scaled to a 240px diameter. Two arcs also cover a full turn.
export function pie(values: number[]): string[] {
  const total = values.reduce((sum, v) => sum + v, 0);
  if (!Number.isFinite(total) || total <= 0 || values.some(v => v < 0)) return [];
  const at = (angle: number) => `${120 * Math.sin(angle)} ${-120 * Math.cos(angle)}`;
  let start = 0;
  return values.map(value => {
    const end = start + 2 * Math.PI * (value / total);
    const arc = 'A120 120 0 0 1';
    const path = `M0 0 L${at(start)} ${arc} ${at((start + end) / 2)} ${arc} ${at(end)} Z`;
    start = end;
    return value ? path : '';
  });
}
