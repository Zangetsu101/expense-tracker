/** The epoch day of a calendar date in UTC. `month` starts at 1. */
export const utcDay = (year: number, month: number, date: number) =>
  Math.floor(Date.UTC(year, month - 1, date) / 86400000);
