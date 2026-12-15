import { Navigate, matchPath, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { homePathFor, useMe } from "../state/AuthContext";
import { seesOnlyQualityChecks } from "../data/roles";

/** The pages a quality-only role works on (contract seesOnlyQualityChecks): their warehouse's Quality checks and their submissions. */
const ALLOWED = ["/:site/quality-checks", "/my-submissions"];

/**
 * Keeps a quality-only role (the QFS Officer, 14 Dec 2026) on their two pages: any other address, an old bookmark to a truck
 * or a production run included, goes back to Quality checks, where every check's form now opens. A courtesy like RequireRole.
 */
export function QualityOnlyGuard({ children }: { children: ReactNode }) {
  const me = useMe();
  const { pathname } = useLocation();
  // With no warehouse yet their home is "/": sending them there again would loop.
  const home = homePathFor(me);
  if (seesOnlyQualityChecks(me.role) && pathname !== home && !ALLOWED.some((p) => matchPath(p, pathname))) return <Navigate to={home} replace />;
  return <>{children}</>;
}
