import { summariseDaily, type SeriesStore } from '../storage/series.ts';
import { CUTOFF_HOURS, summariseSleep } from './sleep.ts';
import { formatLocal, localDayAt, parseBound, startOfLocalDay } from './time.ts';

export interface HealthDay { day: string; steps: number | null; asleepHours: number | null }
export interface HealthWorkout { name: string; startMs: number; minutes: number | null; distanceKm: number | null }
export interface Health { days: HealthDay[]; workouts: HealthWorkout[] }

/** Steps and sleep for the last few local days, and the workouts in them. A day with no reading is null, never zero. */
export async function healthDays(series: SeriesStore, { now, zone, days }: { now: number; zone: string; days: number }): Promise<Health> {
  const names = [localDayAt(now, zone)];
  while (names.length < days) names.unshift(localDayAt(startOfLocalDay(names[0]!, zone) - 1, zone));
  const first = startOfLocalDay(names[0]!, zone);
  // A night belongs to the day it ends on, so the first one starts the evening before.
  const evening = parseBound(names[0]!, 'from', zone, -CUTOFF_HOURS);
  const [rows, workouts] = await Promise.all([
    series.queryMetrics({ fromMs: evening, toMs: now }), series.queryWorkouts({ fromMs: first, toMs: now }),
  ]);
  const steps = new Map(summariseDaily(rows.filter((r) => r.metric === 'step_count' && r.tsMs >= first), zone).map((d) => [d.day, Math.round(d.sum)]));
  const nights = new Map(summariseSleep(rows.filter((r) => r.metric === 'sleep_analysis'), zone, (ms) => formatLocal(ms, zone)).map((n) => [n.night, n.asleepHours]));
  return {
    days: names.map((day) => ({ day, steps: steps.get(day) ?? null, asleepHours: nights.get(day) ?? null })),
    workouts: workouts.reverse().map((w) => ({
      name: w.name, startMs: w.startMs, minutes: w.durationS === null ? null : Math.round(w.durationS / 60),
      distanceKm: w.distanceKm === null ? null : Math.round(w.distanceKm * 100) / 100,
    })),
  };
}
