import { isUnlistedOrigin } from "@anagroci/contract/domain/origin";
import { useTracking } from "../../state/TrackingContext";
import { UNLISTED_ORIGIN } from "../receipt/originPicker";
import { Field } from "../ui/Input";
import { SearchSelect } from "../ui/SearchSelect";

/** A BKT's origin (24 Dec 2026): picked from Masters › Origins exactly as at reception, never typed. */
export function TransferOriginField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const { masters, refreshMasters } = useTracking();
  return (
    <Field label="Origin" hint={isUnlistedOrigin(value, masters.origins) ? UNLISTED_ORIGIN : undefined}>
      <SearchSelect id={id} value={value} options={masters.origins} onOpen={refreshMasters} onChange={onChange} placeholder="Choose an origin…" />
    </Field>
  );
}
