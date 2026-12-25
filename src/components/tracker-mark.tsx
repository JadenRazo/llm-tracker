/** Three shoots from one root: one for each lab. The same drawing is the tab icon (src/app/icon.svg). */
export function TrackerMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="tracker-mark">
      <g fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M16 29V13" /><path d="M16 27C16 20.5 12.4 18 7.6 17.4" /><path d="M16 27C16 20.5 19.6 18 24.4 17.4" /></g>
      <g fill="currentColor"><path d="M16 15.5C11.4 12 11.6 6.4 16 1.8c4.4 4.6 4.6 10.2 0 13.7Z" /><path d="M9.6 18.2C5 19 1.6 16 1.4 10.8 6.4 10.4 9.8 13.2 9.6 18.2Z" /><path d="M22.4 18.2c4.6.8 8-2.2 8.2-7.4-5-.4-8.4 2.4-8.2 7.4Z" /></g>
    </svg>
  );
}
