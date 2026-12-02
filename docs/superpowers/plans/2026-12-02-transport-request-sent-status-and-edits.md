# Transport Request → SHIPME: Sent Status + Post-Send Edits — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** MAY's `/may/transport-request` shows per-BL "sent to SHIPME" status. Edits made after sending (add / edit / move date / remove BL) apply to SHIPME immediately and are announced in the LINE group "แจ้งเตือนแพลนลากตู้".

**Architecture:**
- **KOLA keeps its own copy** of what it last sent per BL (`shipme_transport_sent`) plus a change log (`shipme_transport_changes`).
- **Pure functions** compare page rows with the copy and plan the SHIPME calls:
  - date moves → new SHIPME `kolaTransportMove` (wraps the existing `planReschedule`)
  - removals → new SHIPME `kolaTransportRemove`
  - adds and edits → existing `kolaTransportPush`
- **Recording and notifying:** only the changes SHIPME confirms are recorded in the copy. One LINE message per send goes out through the dedicated OA (ERP - KOLA [TrnRq]).

**Tech Stack:** Next.js server actions + Drizzle/postgres-js (KOLA `v2/`); SHIPME `v2/` action dispatcher; tests run with `npx tsx` + `node:assert`.

**Spec:** `docs/superpowers/specs/2026-12-02-transport-request-sent-status-and-edits-design.md`

## Global Constraints

- **BL identity** = `keyOf(bl)` (A-Z0-9 uppercase). The same BL with a different TRANSPORT date is a **move**, not a new job.
- **Fields compared:** `source, transportDate, eta, customer, containers (set of keyOf, order-insensitive), quantity, vessel, vesselName, port`. Compare the values **after** `mergeWithJob`.
- **LINE failure must never fail a send** (same rule as `line-notify.ts`). Record the result in `line_ok`.
- **SHIPME removes only `imported_from = 'kola'` rows.** A row whose cost fields are non-zero, or whose `note` / `doc_sent_date` is set, needs `force`.
- **Move reason text:** `แก้จาก ERP-KOLA (<sentBy>)`. Actor: `kola:<sentBy>`.
- **LINE message:** at most 40 item lines, then `…และอีก N รายการ (ดูในเมนู KOLA)`.
- **Backfilled rows** get `sent_by = 'ก่อนมีประวัติ'`.
- **KOLA leave-alone files:** never commit `v2/tsconfig.tsbuildinfo` or `v2/src/lib/engine 29sep-12 nov 2026.xlsx`.
- **SHIPME leave-alone files:** commit only own hunks. `src/lib/dispatch.ts` carries someone else's uncommitted work: rebuild the staged blob from HEAD and add only our lines (`git hash-object -w` + `git update-index --cacheinfo`).
- **KOLA deploy:** commit + push main, then `vercel --prod --local-config v2/vercel.json` from the repo root (sin1).
- **SHIPME deploy:** push to main (Vercel project erp-shipme-ovmf).
- **Copy rules:** user-facing text in Thai, matching the existing `.tr-*` page style.

## Review Focus

1. **SHIPME answers OK for one source but errors for another, or one remove fails:** only the confirmed BLs may enter `shipme_transport_sent` / changes. The failed ones keep their old status so they can be re-sent. (Test in Task 1: `confirmedChanges`.)
2. **The same BL appears twice in the page rows with two different dates:** no automatic move. Both rows are flagged and sent as plain rows. (Task 1: `duplicateBlDates`, `planChanges`.)
3. **"Not in sheet any more" rows:** must only appear for sources whose tab was actually read this round. A BL moved to another date in the sheet must offer a move, not a remove. (Task 1: `goneRows`.)
4. **Containers in a different order, or AI-read containers corrected by KOLA:** must not count as an edit. (Task 1: `compareRow`.)
5. **LINE OA not configured, or the push throws:** the send still succeeds and the response says LINE was skipped / failed. (Task 4: the action catches; verified manually in Task 7.)

---

### Task 1: Pure diff / planning / LINE text (KOLA)

**Files:**
- Create: `v2/src/lib/transport-request/sent.ts`
- Test: `v2/tests/transport-sent.ts`
- Modify: `v2/package.json` (script `"test:transport": "tsx --tsconfig tsconfig.json tests/transport-request.ts && tsx --tsconfig tsconfig.json tests/transport-sent.ts"`)

**Interfaces — Produces:**
```ts
export type SentRow = { blKey: string; bl: string; source: string; transportDate: string; eta: string; customer: string;
  containers: string[]; quantity: number; vessel: string; vesselName: string; port: string; jobId: string | null;
  sentAt: string; sentBy: string };
export type FieldDiff = Record<string, [before: string, after: string]>;
export type RowState =
  | { kind: 'new' }
  | { kind: 'same'; sent: SentRow }
  | { kind: 'edit'; sent: SentRow; fields: FieldDiff }
  | { kind: 'move'; sent: SentRow; fields: FieldDiff };      // fields includes transportDate
export function compareRow(row: TrRow, sent: SentRow | undefined): RowState;
export function duplicateBlDates(rows: TrRow[]): Set<string>;            // blKeys seen with >1 transportDate
export type Gone = { sent: SentRow; movedTo: TrRow | null };             // movedTo = sheet row on another date
export function goneRows(date: string, readSources: string[], rows: TrRow[], sentOnDate: SentRow[], sheetAll: TrRow[]): Gone[];
export type Change = { action: 'add' | 'edit' | 'move' | 'remove'; blKey: string; bl: string; source: string;
  transportDate: string; fromDate: string; fields: FieldDiff; boxes: number };
export type Planned = { moves: { bl: string; fromDate: string; toDate: string }[];
  removes: { bl: string; transportDate: string; blKey: string }[];
  push: TrPreviewRow[]; changes: Change[] };
export function planChanges(merged: TrPreviewRow[], sent: Map<string, SentRow>, removeKeys: string[]): Planned;
export type Outcome = { pushedOk: Set<string>; movedOk: Set<string>; movedMissing: Set<string>;
  removedOk: Set<string>; removedMissing: Set<string> };          // all keyed by blKey
export function confirmedChanges(planned: Planned, outcome: Outcome): Change[];
export function changeLineText(changes: Change[], meta: { at: Date; by: string }): string;
```

`planChanges` rules:
- Rows with `error` are skipped.
- A row whose BL is in `duplicateBlDates(merged)` is sent as `add` / `edit` against its own date and never as `move`.
- `move` → entry in `moves` **and** the row is also in `push`, so containers / ETA update at the new date.
- `same` rows are neither pushed nor recorded.
- `removeKeys` must exist in `sent`, otherwise ignored.

`confirmedChanges` rules:
- `add` / `edit` counts if the blKey is in `pushedOk`.
- `move` counts if it is in `movedOk ∪ movedMissing` **and** in `pushedOk`.
- `remove` counts if it is in `removedOk ∪ removedMissing`.

- [ ] **Step 1: Write failing tests** in `tests/transport-sent.ts`, using `row()` / `sent()` fixtures built like the `row()` helper in `tests/transport-request.ts`:
  - `compareRow(row(), undefined).kind === 'new'`
  - containers `['B','A']` vs sent `['A','B']` → `'same'`
  - port `C3`→`KERRY` → `'edit'` with `fields.port` = `['C3','KERRY']`
  - containers 2→3 → `fields.containers` = `['A, B','A, B, C']`
  - transportDate `2026-12-02`→`2026-12-03` → `'move'` with `fields.transportDate` = `['2026-12-02','2026-12-03']`
  - `duplicateBlDates([row({transportDate:'2026-12-02'}), row({transportDate:'2026-12-03'})])` has the BL key
  - `goneRows('2026-12-02', ['MAESOT FREEZONE'], [], [sent({source:'TRANSIT'})], [])` → `[]` (source not read)
  - a sent BL absent from the rows, with a sheet row dated `2026-12-03` → `movedTo.transportDate === '2026-12-03'`
  - absent everywhere → `movedTo === null`
  - `planChanges`: 1 new + 1 edit + 1 move + 1 same + removeKeys [sentOnly] → `moves.length 1`, `removes.length 1`, `push.length 3`, change actions `['add','edit','move','remove']`
  - `planChanges` with duplicate BL dates → `moves.length 0`
  - `confirmedChanges` where push failed for the edited BL → that `edit` is absent and the others are present
  - remove in `removedMissing` → counted
  - `changeLineText` contains `➕ เพิ่ม 1`, `✏️ แก้ 1`, `📅 ย้ายวัน 1`, `🗑 ลบ 1`, `2/12 → 3/12`, `ตู้`
  - with 45 adds, contains `…และอีก 5 รายการ`

- [ ] **Step 2: Run:** `cd v2 && npx tsx --tsconfig tsconfig.json tests/transport-sent.ts` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `sent.ts` with the signatures above. Rules:
  - Values are compared as strings.
  - Containers are compared as sorted unique `keyOf`, displayed joined by `', '`.
  - Dates show as `d/m` in the LINE text.
  - The message header is `🚚 MAY ส่งตารางขนส่ง → SHIPME · <d/m/yyyy HH:mm> · <by>`, using Bangkok time.

- [ ] **Step 4: Run:** `npm run -s test:transport` (from `v2/`) — Expected: `transport-request: PASS` and `transport-sent: PASS`.

- [ ] **Step 5: Commit** `git add v2/src/lib/transport-request/sent.ts v2/tests/transport-sent.ts v2/package.json && git commit -m "…"`

### Task 2: KOLA tables + migration + backfill script

**Files:**
- Modify: `v2/src/db/schema.ts` (append 2 tables)
- Create: `v2/scripts/migrate-transport-sent.ts`, `v2/scripts/backfill-transport-sent.ts`
- Modify: `v2/package.json` (`"migrate:transport-sent"`, `"backfill:transport-sent"`)

**Interfaces — Produces:** Drizzle `shipmeTransportSent`, `shipmeTransportChanges`.

`shipme_transport_sent`
- **Columns:**
  - `bl_key text pk`, `bl text not null`, `source text not null`, `transport_date text not null`
  - `eta text not null default ''`, `customer text not null default ''`
  - `containers text not null default '[]'`, `quantity int not null default 0`
  - `vessel`, `vessel_name`, `port` (text not null default '')
  - `job_id text`, `sent_at timestamptz not null default now()`, `sent_by text not null default ''`
- **Index:** `(transport_date)`
- **RLS:** enabled

`shipme_transport_changes`
- **Columns:**
  - `id text pk`, `batch_id text not null`, `at timestamptz not null default now()`, `by text not null`
  - `action text not null`, `bl text not null`, `source text not null default ''`
  - `transport_date text not null default ''`, `from_date text not null default ''`
  - `fields text not null default '{}'`, `line_ok boolean`
- **Indexes:** `(at desc)`, `(transport_date)`, `(batch_id)`
- **RLS:** enabled

- [ ] **Step 1:** Write `migrate-transport-sent.ts` in the `migrate-do-charges.ts` style (`create table if not exists …`, re-runnable).

- [ ] **Step 2:** Write `backfill-transport-sent.ts`:
  - Reads `SHIPME_DATABASE_URL` (exit with a message if unset): `select … from transport_records where imported_from='kola'`.
  - Keeps the latest `transport_date` per `bl_key`.
  - Inserts into KOLA with `on conflict (bl_key) do nothing`, `sent_by='ก่อนมีประวัติ'`, `sent_at=updated_at`.
  - Prints counts. Adds no change rows.

- [ ] **Step 3:** `cd v2 && npx tsc --noEmit -p .` — Expected: no output.

- [ ] **Step 4:** Run the migration on **erp-kola-test** only (`set -a; source .env.vercel-test; set +a; npm run -s migrate:transport-sent`), after confirming the URL is not production. Expected: no error.
  - **Production migration + backfill happen in Task 7.**

- [ ] **Step 5: Commit.**

### Task 3: SHIPME `kolaTransportMove` / `kolaTransportRemove`

**Files (SHIPME repo `/Users/toon/Projects/ERP-SHIPME/v2`):**
- Modify: `src/lib/transport-clean.ts` (add pure `hasCosts`)
- Modify: `src/lib/kola-transport.ts` (2 actions)
- Modify: `src/lib/dispatch.ts` (wire both — own hunks only)
- Test: `test/transport-kola.test.ts`

**Interfaces — Produces:**
```ts
export function hasCosts(r: { doFee: number; dem: number; extraMovement: number; storage: number; liftOn: number; liftOff: number;
  overtime: number; sealFee: number; prb: number; prbService: number; detention: number; repairFee: number; note: string; docSentDate: string }): boolean;
kolaTransportMove(body: { token, bl, fromDate, toDate, sentBy }) → { ok:true, bl, from, to } | { ok:false, error:'not_found'|'bad_date'|'same_date'|… }
kolaTransportRemove(body: { token, rows:[{ bl, transportDate }], force?: boolean, sentBy })
  → { ok:true, removed: string[], missing: string[], hasCosts: string[] }   // BL strings as given
```

- `kolaTransportMove` calls `planReschedule({ date: fromDate, bl, toDate, reason: 'แก้จาก ERP-KOLA (<sentBy>)' }, { username: 'kola:<sentBy>' })`.
- `kolaTransportRemove`:
  - Looks up by `blKeyOf(bl)` + `transportDate`.
  - A row not found, or with `imported_from !== 'kola'` → `missing`.
  - `hasCosts && !force` → `hasCosts` list, not deleted.
  - Otherwise delete → `removed`.
  - At most 300 rows.

- [ ] **Step 1: Failing test:**
  - `hasCosts(zero)` false
  - `hasCosts({...zero, storage: 500})` true
  - `hasCosts({...zero, note: 'x'})` true

  Run `npx tsx --test test/transport-kola.test.ts` — Expected: FAIL (`hasCosts` not exported).
- [ ] **Step 2:** Implement `hasCosts`, then both actions, with the `kolaDenied(body)` check first.
- [ ] **Step 3:** `npx tsx --test test/*.test.ts && npx tsc --noEmit` — Expected: all pass, no output.
- [ ] **Step 4:** Stage only own hunks, then verify the staged tree in a `git checkout-index` copy: `tsc` + tests. Commit and push. Check that the erp-shipme-ovmf status is `success` (`gh api repos/7GHz-Dev/ERP-SHIPME/commits/<sha>/statuses`).

### Task 4: KOLA server — load state, send edits, record, LINE

**Files:**
- Modify: `v2/src/lib/line-accounts.ts` (`transportLineTarget`)
- Modify: `v2/src/lib/actions/line.ts` (`setTransportLineAccount`)
- Create: `v2/src/lib/transport-request/sent-store.ts` (DB read/write)
- Modify: `v2/src/lib/actions/transport-request.ts`

**Interfaces:**
- **Consumes:** Task 1 (`compareRow`, `goneRows`, `planChanges`, `confirmedChanges`, `changeLineText`), Task 2 tables, Task 3 SHIPME actions.
- **Produces:**
```ts
// line-accounts.ts
export const TRANSPORT_LINE_SETTING = { type: 'lineSetting', code: 'transportAccount' } as const;
export async function transportLineAccountId(): Promise<string | null>;   // setting, else the single account whose name contains 'TrnRq'
export async function transportLineTarget(): Promise<LineTarget | null>;  // that account's { token, groupId } when both set
// actions/line.ts (ADMIN)
export async function setTransportLineAccount(formData: FormData): Promise<void>;  // field id
// sent-store.ts
export async function sentByKeys(keys: string[]): Promise<Map<string, SentRow>>;
export async function sentOnDate(date: string): Promise<SentRow[]>;
export async function recordChanges(changes: Change[], merged: TrPreviewRow[], by: string): Promise<string>; // upsert/delete copy + insert log in 1 tx, returns batchId
export async function markLine(batchId: string, ok: boolean): Promise<void>;
export async function historyBatches(date: string | null, limit?: number): Promise<HistoryBatch[]>;
export type HistoryBatch = { batchId: string; at: string; by: string; lineOk: boolean | null; changes: Change[] };
// actions/transport-request.ts
loadSheetTransport(date?) → adds { states: Record<number, RowState>, gone: Gone[] }   // states keyed by line
previewTransport(rows) → adds { states: Record<number, RowState>, gone?: never }
pushTransport(rows, opts?: { remove?: string[]; force?: string[] })
  → { ok:true, rows, shipme, shipmeError, applied: Change[], line: 'ok'|'failed'|'skipped', needsForce: string[] }
transportHistory(date?: string) → { ok:true, batches: HistoryBatch[] } | Fail
```

**`pushTransport` order:**
1. Re-match with KOLA jobs, then `planChanges(merged, await sentByKeys(...), opts.remove)`.
2. For each move, call `kolaTransportMove`. `not_found` → add to `movedMissing` and add a warning.
3. Call `kolaTransportRemove` with `force: true` only for keys in `opts.force`. `hasCosts` results → `needsForce`.
4. Call `kolaTransportPush` per source, as today.
5. Compute `confirmedChanges`, then `recordChanges`.
6. Push `changeLineText` to `transportLineTarget()` inside `try/catch`. Not configured → `'skipped'`. Then `markLine`.

**Other rules:**
- `loadSheetTransport` computes `gone` with `readSources` = sources of the tabs that returned rows (no error), and `sheetAll` = all rows of those tabs.
- `previewTransport` no longer needs to call SHIPME for rows that are `same`? **Ruling for the builder:** keep calling SHIPME for all sendable rows (unchanged behaviour), and only add `states`.

- [ ] **Step 1:** `npx tsc --noEmit -p .` must stay clean after each file. There is no DB test harness, so correctness rests on the Task 1 tests. Add a test to `tests/transport-sent.ts` that asserts `changeLineText([])` returns `''`, then skip the LINE push when the text is empty.
- [ ] **Step 2:** Implement in the file order listed above.
- [ ] **Step 3:** `npm run -s test:transport && npx tsc --noEmit -p .` — Expected: PASS, no output.
- [ ] **Step 4: Commit.**

### Task 5: Monitor page — choose the transport LINE OA

**Files:** Modify `v2/src/app/(app)/master/monitor/page.tsx`.

**Interfaces — Consumes:** `transportLineAccountId`, `setTransportLineAccount`.

- [ ] **Step 1:** In each OA card, add the badge `แจ้งตารางขนส่ง` on the account that `transportLineAccountId()` returns. On other cards add a button `ใช้แจ้งตารางขนส่ง` (form → `setTransportLineAccount`).
- [ ] **Step 2:** `npx tsc --noEmit -p .` — Expected: clean. **Commit.**

### Task 6: Page UI — status, gone rows, confirm summary, history

**Files:** Modify `v2/src/components/TransportRequestImport.tsx`, `v2/src/app/globals.css`.

**Interfaces — Consumes:** Task 4 action shapes.

- [ ] **Step 1:** A "สถานะ" column, from `states[line]`:
  - `ยังไม่ส่ง`
  - `ส่งแล้ว · d/m HH:mm · by`
  - `ส่งแล้ว · มีแก้: <fields>`, with before → after in `title` and `small`
  - `ย้ายวัน d/m → d/m`
- [ ] **Step 2:** Rows below the table from `gone` (`.tr-row-gone`, grey):
  - `movedTo` set → button `ย้ายวันใน SHIPME`. This appends `movedTo` to `rows` and clears the check.
  - otherwise → checkbox `ลบออกจาก SHIPME`, collected into `remove`.
  - Each `same` / `edit` row also gets a small `ลบออกจาก SHIPME` toggle.
- [ ] **Step 3:** The push button label becomes `ส่งการแก้ไขให้ SHIPME` when any edit / move / remove exists. The confirm dialog lists the counts and up to 10 lines per action, using `changeLineText`-like wording built client-side from `states`.
- [ ] **Step 4:** `needsForce` → a second confirm (`BL … ใน SHIPME กรอกค่าใช้จ่ายแล้ว ลบต่อไหม`) → re-send with `force`.
- [ ] **Step 5:** Section `ประวัติการส่ง / แก้ไข` → `transportHistory(sheetDate || null)`. Each batch shows time · by · counts · `LINE ✓/✗/—`, expandable. Refresh it after each push.
- [ ] **Step 6:** Show LINE `skipped` as the note `ยังไม่ได้ตั้ง OA แจ้งตารางขนส่ง`.
- [ ] **Step 7:** Visual check with a temporary harness page + playwright-core using system Chrome. Cover: statuses, gone rows, and the confirm dialog at desktop and 390px width. Delete the harness afterwards. `npx tsc --noEmit -p .` must be clean. **Commit.**

### Task 7: Docs, migrate, backfill, deploy, smoke test

**Files:** Modify `v2/docs/SHIPME-TRANSPORT-REQUEST.md` (new actions, tables, LINE OA, removal plan).

- [ ] **Step 1:** Update the docs:
  - the `kolaTransportMove` / `kolaTransportRemove` rows in the action table
  - a "สถานะ / แก้ไขหลังส่ง" section
  - in "ถอดออก", list the 2 tables + `sent*.ts` + the backfill script
- [ ] **Step 2:** Run the production migration: `cd v2 && npm run -s migrate:transport-sent` (`.env.local` = production).
- [ ] **Step 3:** Run the backfill with SHIPME's DB URL from `/Users/toon/Projects/ERP-SHIPME/v2/.env`. Load it as `SHIPME_DATABASE_URL` without echoing it, then `npm run -s backfill:transport-sent`. Expected: the printed count of rows inserted.
- [ ] **Step 4:** Confirm SHIPME (Task 3) is deployed, then commit + push KOLA and run `vercel --prod --local-config v2/vercel.json`. Check `vercel inspect` shows sin1 + Ready.
- [ ] **Step 5:** Smoke checks:
  - `/may/transport-request` → 307 (login).
  - Run a node script through `sent-store` that prints the counts for `sentOnDate(today)`.
  - Send one LINE test through `transportLineTarget()` via the monitor page test button (the user already did this once).
- [ ] **Step 6:** Report to the user. A full round trip as MAY (send → edit → move → remove → LINE) still needs the user, logged in.
