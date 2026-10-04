import { useStore, type Route } from "../store/store";
import { ROUTE_TITLES, navLabel } from "./nav";

/** A page's heading, in the same words the sidebar uses for this person. */
export function PageName({ route }: { route: Route }) {
  const { effectiveUser } = useStore();
  return <h1>{navLabel(effectiveUser?.role, route, ROUTE_TITLES[route].title)}</h1>;
}
