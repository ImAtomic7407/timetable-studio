import type { ReactNode } from "react";
import { useStore } from "../store/store";
import { opensPerson, type PersonKind } from "./thingLinks";

/**
 * A person's name anywhere in the office. A tap opens their card (ThingCard) over the page,
 * and back closes it again. Plain text when the card could not open for this sign-in.
 */
export function Person({ kind, id, children }: { kind: PersonKind; id: string | null | undefined; children: ReactNode }) {
  const { maps, allowedRoutes, openThing } = useStore();
  if (!id || !opensPerson(kind, id, maps.teachers, allowedRoutes)) return <>{children}</>;
  return (
    <button type="button" className="name-link" onClick={(e) => { e.stopPropagation(); openThing({ kind, id }); }}>
      {children}
    </button>
  );
}
