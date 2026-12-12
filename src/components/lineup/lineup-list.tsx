import Link from "next/link";
import { listRow, type ModelView } from "@/lib/lineup/view";
import { FieldText } from "./field-text";

/**
 * The rest of one provider's current lineup, in the provider's order, under its
 * flagship card: a compact, secondary list with no card chrome. Renders nothing
 * when the provider lists only its flagship.
 */
export function LineupList({ id, lab, models }: { id: string; lab: string; models: readonly ModelView[] }) {
  if (!models.length) return null;
  return (
    <div className="lineup-more">
      <p className="lineup-more-heading" id={id}>Also in {lab}’s current lineup</p>
      <ul className="lineup-list" aria-labelledby={id}>
        {models.map((model) => {
          const row = listRow(model);
          return (
            <li key={row.id} className="lineup-row" data-model-id={row.id} data-flagship="false">
              <Link href={`/models/${row.id}`} className="lineup-row-name">{row.name}</Link>
              {row.tagline && <p className="lineup-row-tagline" title={row.tagline}>{row.tagline}</p>}
              <dl className="lineup-row-specs">
                <div>
                  <dt>In / out per 1M tokens</dt>
                  <dd data-field-state={row.price.field.state} title={row.price.title}>
                    <FieldText field={row.price.field}>{row.price.parts ? <><span className="lineup-nowrap">{row.price.parts[0]}</span> / <span className="lineup-nowrap">{row.price.parts[1]}</span></> : row.price.field.text}</FieldText>
                  </dd>
                </div>
                <div>
                  <dt>Context</dt>
                  <dd data-field-state={row.context.field.state} title={row.context.title}><FieldText field={row.context.field}><span className="lineup-nowrap">{row.context.text}</span></FieldText></dd>
                </div>
              </dl>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
