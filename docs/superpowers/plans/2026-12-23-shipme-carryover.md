# ตู้ตกค้างกดที่ SHIPME — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans

**Goal:** SHIPME กดตกค้าง ปรับแพลนตัวเองทันที แล้ว KOLA + TTN รับทราบและปรับตาม
**Architecture:** SHIPME เก็บเหตุการณ์ใน `transport_reschedules` → สะกิด `/api/tr/poke` → KOLA ดึง `kolaCarryEvents` เก็บใน `shipme_carries` + สร้างรอบ TTN → รายงานกลับ `kolaCarryStatus`
**Spec:** `docs/superpowers/specs/2026-12-23-shipme-carryover-design.md`

## Global Constraints

- ทั้ง BL เสมอ · ห้ามแตะไฟล์ค้างของคนอื่น (SHIPME ทำใน worktree) · ทดสอบกับฐานทดสอบเท่านั้น
- เหตุการณ์: `{ id, kind: 'carry'|'undo', refId, bl, fromDate, toDate, reason, by, at, boxes, carry }`
- `carry` = `{ count, first, from, reason, log: [{ from, to, reason }] }` (สถานะหลังเหตุการณ์ · count 0 = ไม่ตกค้าง)
- สถานะกลับ: `{ id, kola: { state, by, at, detail }, ttn: { state, by, at, detail } }`

## Review Focus

- สะกิดหายหรือดึงพร้อมกันสองคำขอ → ได้รอบ TTN รอบเดียว
- ตกค้างแล้วยกเลิกก่อน KOLA รับทราบ → รับทราบครั้งเดียว จบที่วันเดิม
- มีการแก้ไขรอคอนเฟิร์มตอนรับทราบ → การแก้ไขไม่หาย วันไม่ย้อน
- เปิดแพลนวันเดิมค้างไว้แล้วกดบันทึก → BL ไม่กลับมา
- ตกค้างซ้ำหลายวัน → ทุกวันเก่ามีแถวทึบชี้ไปวันถัดไปของครั้งนั้น

### Task 1: SHIPME — กติกา + ข้อมูล + API
Files: `drizzle/0037_*.sql`, `src/db/schema.ts`, `src/lib/plan-carry-rules.ts`, `src/lib/plan-carry.ts`, `plan-reschedule.ts`, `plans.ts`, `kola-rounds.ts`, `dispatch.ts`, `test/plan-carry.test.ts`
Produces: actions `planCarry {date,bl,toDate,reason}`, `planCarryUndo {id}`, `kolaCarryEvents`, `kolaCarryStatus {items}`; `planLoad.carries`
- [ ] เทสต์กติกา (carryOf, blockedBy) ล้มก่อน → เขียน → ผ่าน
- [ ] เทสต์กับ Postgres จำลอง: กด · ซ้ำ · ยกเลิก · บันทึกแพลนเก่า · รายงานสถานะ → ผ่าน · commit

### Task 2: SHIPME — หน้าแพลนงาน
Files: `public/job-plan.js`, `public/admin.html`
- [ ] ปุ่ม · หน้าต่าง · แถวทึบ · แถวส้ม + สถานะ · ยกเลิก · commit

### Task 3: TTN — แถวทึบวันเดิม
Files: `public/js/lib/jobs.js` (`carriedOut(job, date)`), `public/js/pages/plan.js`, css, `tests/unit/jobs.test.js`
- [ ] เทสต์ `carriedOut` ล้ม → เขียน → ผ่าน · commit

### Task 4: KOLA — รับเหตุการณ์ · ส่งต่อ TTN · รับทราบ
Files: `src/db/schema.ts` (`shipmeCarries`), `scripts/migrate-shipme-carry.ts`, `src/lib/transport-request/shipme-carry.ts` (กติกา), `shipme-carry-store.ts` (`pullCarries`, `ackCarries`, `reportCarries`), `hub.ts`, `hub-store.ts`, `hub-sync.ts`, `hub-actions.ts`, `hub-text.ts`, `actions/plan-hub.ts` (`hubAckCarry`), `PlanHub.tsx`, `tests/transport-carry.ts`, `scripts/test-plan-hub.ts`
- [ ] เทสต์กติกาล้ม → เขียน → ผ่าน · เทสต์ฐานทดสอบ · เอาปุ่มเดิมออก · commit

### Task 5: ลองทั้งสายในเบราว์เซอร์ (SHIPME จำลอง + KOLA ฐานทดสอบ) · build · ตรวจทวน · ขึ้น TTN → KOLA → SHIPME
