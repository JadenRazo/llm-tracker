/**
 * What a visitor has set on a page, kept with its entry in the browser's history. Back from a model page, the chart stands
 * at the day they chose and the prices at their job, while a new visit starts at today. An address would do the same, but
 * every move of a slider would then ask the server for another page.
 */
const FIELD = "kept";
type Kept = Record<string, unknown>;

export function readKept<T>(key: string): T | undefined {
  return (window.history.state?.[FIELD] as Kept | undefined)?.[key] as T | undefined;
}

let waiting: Kept = {}, timer = 0;

export function keep(key: string, value: unknown) {
  const address = window.location.href;
  waiting = { ...waiting, [key]: value };
  clearTimeout(timer);
  // A moved slider changes many times a second, and Safari refuses more than a hundred of these writes in half a minute.
  timer = window.setTimeout(() => {
    const now = waiting;
    waiting = {};
    if (window.location.href !== address) return;
    const state = window.history.state ?? {};
    // The method of the prototype: Next.js puts its own in front of it, which would start a navigation.
    try { History.prototype.replaceState.call(window.history, { ...state, [FIELD]: { ...state[FIELD], ...now } }, ""); } catch { /* Only the way back is less comfortable. */ }
  }, 200);
}
