/**
 * Which days the simulated market trades (not a test). By default every weekday, 9:30 AM to 4:00 PM ET: the plays that
 * were built on that keep it. `useRealCalendar` puts the exchanges' own 2027 holidays and half days in force instead,
 * for a play about the weeks whose edges move. One calendar per process, like the clock: two worlds never run at once.
 */
const HOLIDAYS = ['2026-11-26', '2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24'];
/** Trading ends at 1:00 PM ET, and on the 23-hour day at 5:00 PM instead of 8:00 PM. */
const HALF_DAYS = ['2026-11-27', '2026-12-24', '2027-11-26'];
let real = false;
export const useRealCalendar = (on: boolean) => { real = on; };
export const holidays = () => (real ? HOLIDAYS : []);
export const halfDays = () => (real ? HALF_DAYS : []);
const weekday = (date: string) => { const d = new Date(`${date}T12:00:00Z`).getUTCDay(); return d >= 1 && d <= 5; };
export const isSession = (date: string) => weekday(date) && !holidays().includes(date);
/** When the regular session of a trading day ends, ET. */
export const closeEt = (date: string) => (halfDays().includes(date) ? '13:00' : '16:00');
