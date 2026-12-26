/** Whether a day (or a month, "2026-02") is on the calendar: "2026-02-30" and "2025-13-01" are not. Never throws. */
export const realDay = (value: string): boolean => /^\d{4}-\d{2}(-\d{2})?$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
