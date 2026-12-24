# User management

**Status: built.** Per-warehouse scoping, a submit → approve flow for the quality checks, and roles that each do one
job. Role and form definitions live in `packages/contract/src/data/roles.ts`, which both the API and the UI read.

The order (user, 24 Dec 2026): **Admin → Branch Manager → Warehouse Incharge → QFS Officer and Price Approval**, the last two
at the same level. The Branch Manager is above the Incharge but mostly reads: being higher doesn't mean editing more.

## Roles

| Role | Scope | What they do |
|---|---|---|
| **Admin** | all warehouses | Creates users, sets roles, assigns each person to **one warehouse**, and assigns each warehouse its Unit/Central type. Can do everything a Warehouse Incharge can, at any warehouse. |
| **Branch Manager** | one warehouse | Creates and edits **delivery plans**, and monitors the rest, read-only: the dashboard, deliveries, trucks waiting, quality checks and supplier totals, for **every truck at their warehouse**. Sees prices, can't set them. Can ask the Warehouse Incharge to add a supplier. |
| **Warehouse Incharge** | one warehouse | Enters the reception (gate, supplier and fiche, weighing, unloading, bin, GRN weight), and manages bins, warehouse activities, transfers and issuing RCN to production, **with no approval**. Approves or rejects QFS submissions and supplier requests. Doesn't see or write the price and the amount. Can correct any other entry at their warehouse; every correction is audited. |
| **QFS Officer** | one warehouse | Sees what identifies each load and enters its quality results (moisture, nut count, cut test, jute bags), sent for approval. Can't edit the truck or the warehouse. |
| **Price Approval** | one warehouse | Sets the **negotiated price** directly on the truck, with no approval, once the truck reaches its GRN step. Reads the trucks and the delivery plans; can change nothing else. May correct a price until the record locks (GRN weight and price both in); after that the Incharge or an Admin reopens it. |

Assumption worth confirming with the client: "request branch manager to add suppliers" was read as
the **Branch Manager requesting the Warehouse Incharge**.

## Warehouses: Unit and Central

`Warehouse.type` is `UNIT` or `CENTRAL`, set on **site** rows only and never defaulted. It is the
app's operational tier, separate from `Warehouse.kind` (the client's own Village / Regional Central /
Factory wording). The seed sets `BOUAKE → UNIT` and `YAKRO FACTORY → CENTRAL` (only where still
NULL, so an admin's later change isn't undone); an admin changes it under Masters › Warehouses.

A user can only be assigned to a site that has a type, so they always have a section to land in.
A non-admin sees only the section matching their warehouse's type, scoped to their warehouse.

Known gap: `YAMOUSSOUKRO` exists as a site-level row with no type or kind (a live data quirk — it's
also an alias of `YAKRO FACTORY`). It can't have users until an admin types it; you probably want
to leave it alone.

## The approval flow

1. The Warehouse Incharge logs the truck at gate entry, which creates the receipt (the existing flow).
2. The QFS Officer opens the load and fills **their own form** (everything else is read-only for them) and presses
   *Submit for approval*. The Branch Manager's reception form was retired on 24 Dec 2026: the Incharge enters the reception.
   One sent before that can still be approved or rejected.
3. The submission is stored as-is. It touches **no** stage table, so derived status doesn't move.
4. The Warehouse Incharge sees the current → submitted diff on the receipt (or in *Approvals*) and:
   - **Approves** — the values are applied through the normal stage-write code, together with the
     status/timeline change, in one transaction. The timeline shows who approved.
   - **Rejects** with a reason — **final**. Nothing is applied and the form can't be resubmitted;
     the Warehouse Incharge fixes the receipt directly afterwards. (This is separate from rejecting
     the *truck* at QFS, which is still the `n-qfs` fail branch.)
5. No form carries a Lot Number any more: the system issues it when the truck passes quality (Oct 2026
   team feedback), so there is no Lot clash to check at submit or approval.

Every changed field — a Warehouse Incharge's direct edit or an approval — is recorded in
`StageFieldChange` (who, when, old → new, `direct` | `approval`).

### What each form writes

| Form | Stage → field |
|---|---|
| QFS Officer | `n-qfs` Final moisture (%), Final nut count, KOR, FINAL KOR · `n-unload` BON SACS (good bags), HUMID SACS (damp bags), Sacs déchirés (torn bags) — the total SACS is calculated from these three |

The QFS **Pass / Fail** decision is not part of the form: the Warehouse Incharge records it, because a
Fail rejects the truck. Approving the QFS form writes the four measurements only — it sets no
decision, so it doesn't by itself move a receipt past QFS.

The price isn't a form: Price Approval sets it with `PUT /api/receipts/:id/price`.

"Fiche number" is the `FICHE` column, not `FICHE CODE`.

### A duplicate fiche number

A fiche number already on another truck or transfer, at any warehouse, is **refused** ("Invalid fiche: … It wasn't saved"),
typed or read from an uploaded fiche (24 Dec 2026). Two cases aren't refused: a workbook upload, whose rows are kept as they
are, and a transfer's source fiche that matches the supplier truck its RCN came from, which only warns.

### Origin on a transfer

A BKT has an **Origin**, picked from Masters › Origins as at reception (24 Dec 2026): set when lots are put on a truck,
corrected with *Edit BKT*, optional. The Central warehouse sees it with everything else the Unit warehouse entered about the
truck, above the reception steps. Its own ORIGIN comes filled in from the BKT and can be changed; a later correction of the BKT
follows, unless Central picked another.

### When a bin can be used in production

A truck's RCN counts in its Bin, and the Bin can be issued to production, as soon as the **GRN weight** is recorded. It
doesn't wait for the price or the later reception steps (24 Dec 2026).

## Adding several trucks at once (Warehouse Incharge)

Reception › **Add entries** lists the trucks to add (one or many): a labelled card per truck on phones, tablets and laptops, one line per truck on
a wide screen, with the fields known at the
gate — date of arrival, vehicle no. (required), supplier (a picker that fills both supplier name and
LBA code), delivery plan, credit/cash, origin, remarks. **Create** opens every row as a receipt in one
step, at the incharge's own warehouse.

- **All or nothing.** Every row is checked first and everything is written in one transaction, so a
  bad row (say row 7 has no vehicle no., or a date that isn't a real `YYYY-MM-DD`) creates *no*
  receipts and the message names the row. Nothing is half-created.
- **Same as a hand-entered truck.** Each row gets the next Receipt ID (`REC-<warehouse code>-<arrival year>-NNN`), the gate/supplier-document
  stages are written through the normal stage code (so status shows *Pending QA*, or *Arrived* if the
  row had no supplier details), and every field is audited. Weights, lot, bin, etc. are filled on each
  receipt afterwards.
- Blank rows are ignored; new rows copy the previous row's date; Enter jumps to the same column in the
  next row; a row can be duplicated (keeps supplier and date, clears vehicle and fiche). At most 200
  trucks per batch.
- Warehouse Incharge and admin only — no other role can reach it. Columns are
  defined in `packages/contract/src/data/batchEntry.ts`.
- For a large backlog that already exists in a workbook, the Reception *Upload* is still the better tool.

## Enforcement

- **Sign-in:** httpOnly session cookie; every `/api/*` route except health and login is 401 without it.
- **Warehouse scope:** non-admins are pinned to their own warehouse; asking for another is 403.
- **Default-deny for Branch Manager / Price Approval / QFS Officer:** `backend/src/auth/policy.ts` lists the only
  requests they can make.
- **Supplier assignment** no longer limits what a Branch Manager sees (24 Dec 2026): it lists the suppliers they look after.
- The UI hides what a role can't use (`config/nav.ts` `roles`, `RequireRole`, read-only stage cards),
  but the API is the actual gate.

## Not built / left alone

- **Old data has no actor.** Seeded and imported receipts, and their timeline entries, keep
  `actorId = NULL` — naming an author for them would be fabricating one.
- **Several warehouses of the same type.** Users are pinned to their own warehouse and the section
  follows its type, but there's no picker for an admin to choose among multiple Unit warehouses; an
  admin sees the two existing sections (Bouaké, Yakro Factory).
- **Roles from the old proposal** (Gate Security, Tally Clerk, Quality Head, Drying Operator,
  Procurement Manager, …) aren't modelled; the Warehouse Incharge covers those stages for now.
- **No self-service password change or password-reset flow** — an admin resets passwords.
- **No login rate limiting.**

## Setting up

**Demo accounts (dev).** `docker compose up --build` seeds one account per role per site, all with the same
password — `demo-pass-123` unless you set `DEMO_PASSWORD`:

| Username | Role | Warehouse |
|---|---|---|
| `admin` | Admin | all |
| `incharge.bouake` | Warehouse Incharge | BOUAKE (Unit) |
| `manager.bouake` | Branch Manager | BOUAKE (Unit) |
| `qfs.bouake` | QFS Officer | BOUAKE (Unit) |
| `price.bouake` | Price Approval | BOUAKE (Unit) |
| `incharge.yakro-factory` | Warehouse Incharge | YAKRO FACTORY (Central) |
| `manager.yakro-factory` | Branch Manager | YAKRO FACTORY (Central) |
| `qfs.yakro-factory` | QFS Officer | YAKRO FACTORY (Central) |
| `price.yakro-factory` | Price Approval | YAKRO FACTORY (Central) |

They are created only if the username doesn't exist yet (a changed password is never reset), and the
Branch Manager starts with **no suppliers** — sign in as `incharge.bouake` and assign some under
*Supplier assignment*. The password is publicly known: for anything shared or deployed, set
`SEED_DEMO_USERS=false` (nothing runs without `SEED_DEMO_USERS=true` and a `DEMO_PASSWORD`) and
create real accounts instead.

**Your own first admin.** Set `ADMIN_USERNAME` (default `admin`) and `ADMIN_PASSWORD`; the seed
creates it only while no admin exists. With no password set, none is created.

```bash
SEED_DEMO_USERS=false ADMIN_PASSWORD='choose-one' docker compose up --build
# or, against a local database:
ADMIN_USERNAME=admin ADMIN_PASSWORD='choose-one' npm run seed -w backend
```

Then, under Masters › Warehouses confirm each warehouse's type; under Users create a Warehouse
Incharge, Branch Manager, QFS Officer and Price Approval per warehouse; the Warehouse Incharge assigns suppliers
under *Supplier assignment*. Set `COOKIE_SECURE=true` when serving over HTTPS.
