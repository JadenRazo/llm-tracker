# Layout rules for phones

Three rules. Break one and a page grows wider than the screen.

1. **Long identifiers** must be able to wrap. Give a flex child `min-width: 0` and its text
   `overflow-wrap: anywhere`. `.model-id` in `src/app/globals.css` and `src/components/model-table.tsx` show how.
2. **Tables** are shown as a list of cards on small screens, and the table itself stands inside an element with
   `overflow-x: auto`. `src/components/model-table.tsx` does both. The page itself must never scroll sideways.
3. **Popovers** (tooltips, menus, dialogs) keep their width, height and position inside the visible screen, with a
   margin. `src/components/ui/use-anchored-popover.ts` does this. Never use `pointer-events-none` on a popover whose
   outside-click handler needs the popover to be a real target.
