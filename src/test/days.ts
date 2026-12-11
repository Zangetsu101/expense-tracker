/** The epoch day of a calendar date in UTC. `month` starts at 1. */
export const utcDay = (year: number, month: number, date: number) =>
  Math.floor(Date.UTC(year, month - 1, date) / 86400000);

/** The number of months from year 0 to a month. `month` starts at 1. */
export const monthIndex = (year: number, month: number) => year * 12 + month - 1;

/** The local time at noon on a calendar date. `month` starts at 1. */
export const localNoon = (year: number, month: number, date: number) =>
  new Date(year, month - 1, date, 12);
