export function timelineTicks(duration: number, width: number): number[] {
  if (!Number.isFinite(duration) || duration <= 0 || width <= 0) return [0];
  const minimum = duration * 64 / Math.max(1, width);
  const power = 10 ** Math.floor(Math.log10(minimum));
  const step = [1, 2, 5, 10].map(n => n * power).find(n => n >= minimum)!;
  return Array.from({length: Math.min(10000, Math.floor(duration / step) + 1)}, (_, i) => Number((i * step).toPrecision(12)));
}

export function timelineFollowScroll(time: number, duration: number, laneWidth: number, viewport: number, scroll: number): number {
  if (duration <= 0 || viewport <= 180) return scroll;
  const x = 150 + Math.max(0, Math.min(1, time / duration)) * laneWidth;
  const maxScroll = Math.max(0, laneWidth + 150 - viewport);
  if (x - scroll > viewport - 24) return Math.min(maxScroll, Math.max(0, x - viewport + 48));
  if (x - scroll < 174) return Math.min(maxScroll, Math.max(0, x - 174));
  return scroll;
}
