const OFFSET = 5 * 60 * 60 * 1000;
export const peruDay = (now = Date.now(), days = 0) => new Date(Number(now) - OFFSET + days * 86400000).toISOString().slice(0,10);
export const sessionTime = (fecha, hora) => Date.parse(`${String(fecha).slice(0,10)}T${String(hora).slice(0,8)}-05:00`);
export const isFutureSession = (fecha, hora, now = Date.now()) => sessionTime(fecha,hora) > now;

export function validCalendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === value;
}
