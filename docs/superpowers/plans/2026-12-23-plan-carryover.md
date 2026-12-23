# ตู้ตกค้าง (Carry-over) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Head Officer กด "ตกค้าง" ที่หน้ากลาง แล้วทั้ง BL ย้ายไปวันใหม่ พร้อมป้ายที่ KOLA / SHIPME / TTN

**Architecture:** ใช้รอบการส่ง action `move` เดิม เพิ่มออบเจ็กต์ `carry` ใน op · KOLA เก็บประวัติในตารางใหม่ `plan_carryovers` และกติกาเป็นฟังก์ชันล้วนใน `carry.ts` · TTN ใช้ `carry` เป็นตัวปลดล็อกวันที่ยืนยันแล้ว · SHIPME ใช้เป็นเหตุผลของการเลื่อนวัน

**Tech Stack:** Next.js 15 + drizzle (KOLA, SHIPME) · plpgsql + ES modules (TTN) · tsx / node:test / vitest · PGlite ในเครื่องสำหรับทดสอบ SQL ของ TTN

**Spec:** `docs/superpowers/specs/2026-12-23-plan-carryover-design.md`

## Global Constraints

- ย้ายทั้ง BL เท่านั้น · ปุ่มใช้ได้เฉพาะ Confirmed ที่วันลาก ≤ วันนี้ (เวลาไทย) · เฉพาะ NAMKANG / ADMIN
- วันใหม่ > วันเดิม และ ≥ วันนี้ · ตั้งต้น = max(วันเดิม+1, วันนี้) ตรงวันอาทิตย์ → จันทร์
- เหตุผลต้องมี ≤ 200 ตัวอักษร: `รถไม่พอ` · `ตู้ยังไม่ปล่อย` · `คิวท่าเรือ` · `เอกสารไม่พร้อม` · อื่น ๆ (พิมพ์เอง)
- ฐานข้อมูลของ TTN และ `.env.local` ของ KOLA = ของจริง: ทดสอบด้วย PGlite / `.env.vercel-test` เท่านั้น
- repo SHIPME และ TTN มีงานค้างของคนอื่น: commit ด้วยชื่อไฟล์เท่านั้น ไม่แก้ไฟล์ที่ค้างอยู่
- ลำดับขึ้นจริง: TTN (SQL → โค้ด) → SHIPME → KOLA (SQL → โค้ด)

## สัญญาระหว่างระบบ

op `move` มี `carry` เพิ่ม และ `fields.carry` เป็นข้อความสำหรับกระดิ่ง / แถบรอรับทราบ:

```jsonc
"carry": { "count": 2, "first": "2026-12-21", "from": "2026-12-23", "reason": "รถไม่พอ" }
// = ป้ายของ BL "หลัง" ทำรายการนี้ · count 0 = ไม่ตกค้างแล้ว (ยกเลิกตกค้าง)
"fields": { "carry": ["", "ตกค้างครั้งที่ 2 · รถไม่พอ"] }   // ยกเลิก = [ข้อความเดิม, ""]
```

## Review Focus

- ดึงชีตวันเดิมซ้ำหลังกดตกค้าง → ไม่เกิดการแก้ไขที่รอ และเมนูไม่เสนอย้ายกลับ (Task 3)
- กดตกค้างขณะมีการแก้ไขที่รอ รวมถึงเลข BL เปลี่ยน → ค่าใหม่ไปพร้อมกัน ประวัติอยู่ใต้เลขใหม่ (Task 3, 4)
- BL ตกค้างแล้วชีตเลื่อนต่อ → กด "ยกเลิกตกค้าง" ไม่ได้ (ไม่ย้ายกลับข้ามการเลื่อนของชีต) (Task 3)
- วันใหม่ยืนยันแพลนที่ TTN แล้ว → ผลรับทราบต้องไม่รายงานว่า "ไม่เปลี่ยนวัน" (Task 1)
- วันเดิมที่ BL ออกไปหมด → วันนั้นยังมีแถวเทาให้เห็น ไม่ขึ้นว่าไม่มีแพลน (Task 5)

---

### Task 1: TTN — ย้ายตู้ตกค้างได้แม้วันเดิมยืนยันแล้ว

**Files:** Create `ERP-TTN/supabase/migrations/2026122302_kola_carryover.sql` · Test: `ERP-TTN/tests/db/kolaCarryover.test.js` + PGlite harness ใน scratchpad

**Interfaces — Produces:** คอลัมน์ `jobs.kola_carry jsonb` (รูปเดียวกับ `carry` · null = ไม่ตกค้าง) · `kola_round_ack_apply` รับ `op.carry`

- [ ] เขียนเทสต์ให้ล้มก่อน: (1) `move` ไม่มี carry จากวันที่ยืนยัน = วันเดิม + `ไม่เปลี่ยนวัน 1` (2) มี carry = `effective_date` ใหม่, `driver_id` null, `kola_carry.count` 1, วันเดิมยัง `confirmed`, summary มี `ตกค้างย้ายวัน 1` ไม่มี `ไม่เปลี่ยนวัน` แม้วันใหม่ยืนยันแล้ว (3) ตู้ที่มี log ไม่ถูกย้อน = ไม่ย้าย, คนขับเดิม, summary มี `รับตู้แล้วไม่ย้าย 1 (<BL>)` (4) มีเงินทดรองโอนแล้ว = summary มี `โอนเงินทดรองแล้ว 1 ตู้` และแถวเงินไม่เปลี่ยน (5) `count: 0` = ย้ายกลับและ `kola_carry` null (6) งานที่ Sale ยกเลิกเอง = ไม่ย้าย
- [ ] เขียน migration: `create or replace` ฟังก์ชันล่าสุดจาก `2026121301` เพิ่มเฉพาะช่วง carry ก่อน `kola_apply_rows` และคง revoke เดิม
- [ ] รันบน PGlite จนผ่าน แล้ว commit

### Task 2: TTN + SHIPME — ป้ายและเหตุผล

**Files:** TTN: `public/js/lib/jobs.js` (`carryText(job): string`), `pages/plan.js`, `pages/sale-jobs.js`, `js/kola-notices.js`, `README.md`, `tests/unit/kolaNotices.test.js`, `tests/unit/jobs.test.js` · SHIPME: `v2/src/lib/kola-round-rules.ts` (`RoundOp.carry`, `moveReason(op, sentBy): string`), `kola-rounds.ts`, `v2/public/kola-rounds.js`, `v2/public/kola-notices.js`, `v2/test/kola-rounds.test.ts`, `v2/test/kola-notices.test.ts`

- [ ] เทสต์: `carryText({kola_carry:{count:2,first:'2026-12-21',from:'2026-12-23',reason:'รถไม่พอ'}})` = `ตกค้างครั้งที่ 2 · ตั้งแต่ 21/12 · รถไม่พอ` · count 1 = `ตกค้างจาก 23/12 · รถไม่พอ` · ไม่มี = `''`
- [ ] เทสต์: `moveReason` count 1 = `ตกค้างจาก 23/12 · รถไม่พอ (ERP-KOLA NAM)` · count 0 = `ยกเลิกตกค้าง (ERP-KOLA NAM)` · ไม่มี carry = `แก้จาก ERP-KOLA (NAM)` ตามเดิม · `cleanOps` ทิ้ง carry ที่รูปผิดหรือไม่ใช่ `move`
- [ ] เทสต์ `changeText`: แสดง `ตกค้างครั้งที่ 1 · รถไม่พอ` / `ยกเลิกตกค้าง`
- [ ] ลงมือ รันเทสต์ทั้งสอง repo + `tsc` ของ SHIPME แล้ว commit แยก repo

### Task 3: KOLA — กติกา (ฟังก์ชันล้วน)

**Files:** Create `v2/src/lib/transport-request/carry.ts` · Modify `hub.ts`, `sent.ts`, `rounds.ts`, `hub-text.ts` · Test: `v2/tests/transport-carry.ts` (เพิ่มเข้า `test:transport`)

**Interfaces — Produces:**
```ts
type CarryOp = { count: number; first: string; from: string; reason: string };
type CarryRow = { id: string; blKey: string; bl: string; fromDate: string; toDate: string; reason: string; by: string; at: string; open: boolean; values: RowValues };
type CarryState = CarryOp & { lastId: string; to: string; oldDates: string[] };
carryStates(rows: CarryRow[]): Map<string, CarryState>              // เฉพาะ open
defaultCarryDate(from: string, today: string, asked?: string): string
checkCarry(toDate: string, reason: string, today: string): string    // '' = ผ่าน
carryChanges(rows: HubRow[], toDate, reason, today): { changes; merged; skipped; records: CarryRecord[] }
undoCarryChanges(rows: HubRow[]): { changes; merged; skipped; undoIds: string[] }
holdCarry<T extends TrRow>(row: T, h: HubRow | undefined): T         // ชีตวันเก่า → วันของหน้ากลาง
carryMsg(changes: Change[], reason: string, waiting: Dest[]): PushMsg
undoCarryMsg(changes: Change[], waiting: Dest[]): PushMsg
```
`HubRow.carry?: CarryState | null` · `Change.carry?: CarryOp` · `HubMark.carry?: string`

- [ ] เทสต์ทุกฟังก์ชัน + Review Focus 3 ข้อแรก + วันอาทิตย์ (`defaultCarryDate('2026-12-26','2026-12-26')` = `2026-12-28`) + Waiting / ขอยกเลิก / วันลากยังไม่ถึง ถูกข้ามพร้อมเหตุผล + ค้างซ้ำนับ 2 และ `first` คงเดิม
- [ ] ลงมือ · `planIntake` และ `menuStates` เรียก `holdCarry` ก่อนเทียบ · รัน `npm run test:transport`

### Task 4: KOLA — ฐานข้อมูลและปุ่ม

**Files:** Create `v2/scripts/migrate-plan-carryover.ts` · Modify `schema.ts`, `hub-store.ts`, `sent-store.ts` (`recordChanges` opts `{ carry?: CarryRecord[]; undoCarry?: string[] }`), `round-send.ts`, `hub-actions.ts` (`carryHub(blKeys, toDate, reason, by)`, `undoCarryHub(blKeys, by)`), `actions/plan-hub.ts` (`hubCarry`, `hubUndoCarry`), `actions/transport-request.ts`, `scripts/test-plan-hub.ts`

- [ ] ตาราง `plan_carryovers`: id · bl_key · bl · from_date · to_date · reason · row (JSON) · batch_id · by · at · open — สร้างซ้ำได้ เปิด RLS แบบตารางอื่น
- [ ] ประวัติเขียนใน transaction เดียวกับรอบการส่ง · BL เปลี่ยนเลข = ย้าย `bl_key` · `settleCancels` ปิด `open`
- [ ] `goneRows` ในเมนูไม่เสนอย้ายกลับวันเก่า
- [ ] เทสต์กับฐานข้อมูลทดสอบ: กด → ประวัติ + วันใหม่ + รอบ 1 รอบ · กดซ้ำด้วยข้อมูลเก่า = StaleStatusError ไม่มีประวัติค้าง · ยกเลิกตกค้าง · เปลี่ยนเลข BL

### Task 5: KOLA — หน้ากลางและเมนู

**Files:** Modify `hub-board.ts`, `hub-copy.ts`, `PlanHub.tsx`, `copy-css.ts`, `TransportRequestImport.tsx`, `docs/SHIPME-TRANSPORT-REQUEST.md` · Test `tests/transport-hub-board.ts`

**Interfaces — Produces:** `HubItem.date`, `HubItem.carry: { text; canUndo } | null`, `HubItem.carryWarn` · `HubDay.carriedIn: { bls; boxes }`, `HubDay.carriedOut: CarriedOut[]` · `HubFilter` เพิ่ม `'carry'` · `hubActionKeys(items, today)` เพิ่ม `carry`, `undo`

- [ ] เทสต์: ตกค้างอยู่บนสุด · วันเดิมมี `carriedOut` แม้ไม่มีแถวอื่น · แถวเทาไม่นับยอด ไม่อยู่ในแถวคัดลอก · ตัวกรอง · TTN รายงาน `รับตู้แล้วไม่ย้าย` ที่มี BL นี้ → `carryWarn`
- [ ] ลงมือ: ปุ่ม + หน้าต่าง + แถวสี + แถวเทา + ป้ายเมนู
- [ ] ตรวจในเบราว์เซอร์กับฐานข้อมูลทดสอบ: กด → สองวัน → ดึงชีตซ้ำ → ยกเลิก (เดสก์ท็อป + มือถือ)

### Task 6: ตรวจทั้งชุดและขึ้นระบบ

- [ ] `tsc` · `test:transport` · `test:plan-hub-db` · `next build` · เทสต์ TTN / SHIPME
- [ ] อ่าน diff ทั้งสามชุดเทียบกับสเปก
- [ ] ขึ้น TTN → ตรวจ → SHIPME → ตรวจ → KOLA → ตรวจ sin1
