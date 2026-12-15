import { PageHeader } from "../../components/ui/PageHeader";
import { formatKg } from "../../components/production/batchUi";
import { ByProductsCard } from "../../components/production/ByProductsPanel";
import { useByProducts } from "../../state/rcnReceipts";
import { useProductionPermissions } from "../../state/AuthContext";
import { ProductionFactorySwitcher } from "../../state/productionFactory";

/**
 * Auxiliary activities (named so 9 Dec 2026, user: "By-products" misled; these are activities connected to production
 * but not in its flow, like cleaning a cooker as against cooking a Lot; 8 Dec 2026, user: "not binded with the flow").
 * Only what the trucks take out is tracked, as the client's dispatch trackers do: no store, no opening or closing stock,
 * no produced-vs-left figures (9 Dec 2026, user: "just display truck table"). What production made of dust and voids,
 * shell dust and black rejection (10 Dec 2026, user) and shell (11 Dec) is shown read-only, from where each is recorded;
 * never a "left".
 */
export function ByProductsPage() {
  const perm = useProductionPermissions();
  const { data, error, reload } = useByProducts();
  const can = { canFloor: perm.factory, canCheck: perm.factoryCheck, canReview: perm.factory };
  const onChanged = () => void reload();
  const made = data?.made;

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Production"
        title="Auxiliary activities"
        lede="Work tied to production but outside a run's flow: the trucks taking waste, black rejection and shell away, and the shell the boiler consumes. For the whole factory."
        actions={<ProductionFactorySwitcher />}
      />
      {error && <p role="alert" className="text-[13px] text-danger-700">{error}</p>}

      {data && (
        <>
          {/* One register, as the client's file 14 is (9 Dec 2026, user: same columns, one form, the category picked in it). */}
          <ByProductsCard
            title="Waste trucks" hint="Calibration dust, cooking waste water and shell dust taken away by truck, as in the Waste Management Dispatch Tracker."
            made={made && [
              { label: "Dust & voids", kg: made.dustKg + made.voidsKg, from: `the intake weighings: dust ${formatKg(made.dustKg)} + voids ${formatKg(made.voidsKg)}` },
              { label: "Shell dust", kg: made.shellDustKg, from: "the Shelling day records" },
            ]}
            streams={["dust_voids", "waste_water", "shell_dust"]} data={data} can={can} onChanged={onChanged}
          />
          <ByProductsCard
            title="Black rejection trucks" hint="Black rejection taken away by truck."
            made={made && [{ label: "Black rejection", kg: made.blackRejectionKg, from: "the Shelling day records" }]}
            streams={["black_rejection"]} data={data} can={can} onChanged={onChanged}
          />
          <ByProductsCard
            title="Shell trucks and the boiler" hint="Shell taken away by truck, as in the Shell Dispatch Tracker, and shell consumed by the factory's boiler, as in its Boiler Consumption sheet."
            made={made && [{ label: "Shell", kg: made.shellKg, from: "the Shelling day records: input − final kernels − shell dust, not weighed" }]}
            streams={["shell"]} boiler data={data} can={can} onChanged={onChanged}
          />
        </>
      )}
    </div>
  );
}
