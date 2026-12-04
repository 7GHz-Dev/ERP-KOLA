# Transport Request + ใบขน / E-Office → ERP SHIPME (เมนูชั่วคราวของ Head Officer — เดิมอยู่ MAY)

**สถานะ:** ใช้ระหว่างที่ KOLA ยังส่งแพลนลากตู้และเอกสารตรวจปล่อยให้ SHIPME เองไม่ได้
**ออกแบบ:** `docs/superpowers/specs/2026-11-26-transport-request-to-shipme-design.md` (root ของ repo)

## ภาพรวม

```
KOLA /nam/transport-request ── kolaTransportPush ──▶ SHIPME transport_records (BL + วันที่ TRANSPORT)
KOLA /nam/transport-docs ──── kolaDocUploadUrl ───▶ signed upload URL
         เบราว์เซอร์ PUT ไฟล์ ──────────────────────▶ SHIPME Supabase Storage (kola-docs/<BL>/…)
                             ── kolaDocRegister ──▶ SHIPME transport_docs
SHIPME แพลนงาน / งานปล่อย ── GET /api/shipme/doc-status ──▶ KOLA (สถานะ DO)
```

## ที่มาของแถว (หน้า /nam/transport-request)

| โหมด | อ่านจาก |
|---|---|
| **จากชีต Transport Request** (ค่าเริ่มต้น) | ไฟล์เดียวกับสคริปต์แจ้งลากตู้ (Apps Script) ผ่าน CSV export — ชีตต้องแชร์แบบ "ทุกคนที่มีลิงก์ดูได้" · ดึง **2 แท็บพร้อมกัน**: MAESOT FREEZONE (gid 727115354 · เฉพาะ **NOTIFY = KOLA**) และ TRANSIT (แท็บ TS 2026 gid 983177311 · ไม่มีคอลัมน์ NOTIFY จึงไม่กรอง · ตู้ที่ 2+ อยู่แถวถัดไปที่ไม่มี BL → รวมเข้างานแถวบน · TOTAL = จำนวนตู้) · ปุ่ม วันนี้ / พรุ่งนี้ / อีก 2 วัน (บอกจำนวน BL · ตู้) หรือเลือกวันที่ = กรองตามคอลัมน์ **TRANSPORT** · แท็บหนึ่งอ่านไม่ได้ยังได้ของอีกแท็บพร้อมคำเตือน · เปลี่ยนไฟล์/แท็บด้วย env `TRANSPORT_REQUEST_SHEET_ID` / `TRANSPORT_REQUEST_SHEET_GID` (MSFZ) / `TRANSPORT_REQUEST_TRANSIT_GID` |
| รูปตาราง | AI อ่านรูป (≤ 5 รูป) |
| วางข้อความจากชีต | Copy จาก Google Sheet / Excel |

**ไฟล์งาน SHIPME รายแถว** — คอลัมน์ "ไฟล์งาน" ในตาราง (MSFZ / TRANSIT แก้ได้) · จากชีต = ตามแท็บ · รูป / วางข้อความ = จากคอลัมน์ ประเภท (TRANSIT… = TRANSIT · อื่น ๆ = MAESOT FREEZONE) · ตอนตรวจ/ส่ง แยกเรียก `kolaTransportPush` ตามไฟล์งานแล้วรวมผล

ทุกโหมดใช้ขั้นตอนเดียวกันต่อ: จับคู่งาน KOLA → ตรวจกับ SHIPME → ส่งให้ SHIPME

## KOLA → SHIPME

- เรียกด้วย `POST {SHIPME_API_URL}` และส่ง body JSON `{ action, token: SHIPME_SYNC_TOKEN, ... }`
- client อยู่ที่ `src/lib/shipme-client.ts`

| action | body | คืน |
|---|---|---|
| `kolaTransportPush` | `source` (MAESOT FREEZONE \| TRANSIT), `rows[]` (`line, transportDate, customer, quantity, bl, containers` (คั่นด้วย `,`), `vessel` (SHIPLINE), `vesselName`, `port`), `commit`, `sentBy` | `{ok, preview[], summary, committed}` (เหมือนปุ่ม "📥 รับ Transport Request" ของ SHIPME) |
| `kolaDocUploadUrl` | `bl, kind (DECL\|EOFFICE), fileName (.pdf), size (≤ 20MB)` | `{ok, storageKey, signedUrl}` |
| `kolaDocRegister` | `storageKey, bl, kind, fileName, size, kolaJobId, declarationNo, sentBy` | `{ok, id}` |
| `kolaDocList` | `limit` (≤ 50) | `{ok, rows[]}` (มี `url` เปิดไฟล์ 1 ชม.) |
| `kolaDocDelete` | `id` | `{ok}` |
| `kolaTransportMove` | `bl, fromDate, toDate, sentBy` | `{ok, bl, from, to}` · ไม่พบแถววันเดิม = `not_found` (ใช้ `planReschedule` เดิม: ค่าใช้จ่ายไม่หาย · ออกจากแพลนวันเดิม · ป้ายเลื่อนมาจาก) |
| `kolaTransportRemove` | `rows[] (bl, transportDate), force, sentBy` | `{ok, removed[], missing[], hasCosts[]}` · ลบเฉพาะแถว `imported_from = kola` · กรอกค่าใช้จ่าย/หมายเหตุ/วันส่งเอกสารแล้วต้อง `force` |

**ส่งซ้ำและอัปไฟล์ซ้ำ**
- ส่งแถวที่มี BL และวันที่ TRANSPORT เดิม จะอัปเดตแถวเดิม
- อัปไฟล์ของ BL และประเภทเดิม ไฟล์ใหม่จะเป็นไฟล์ปัจจุบัน ไฟล์เก่ายังเก็บไว้

## สถานะส่งแล้ว + แก้ไขหลังส่ง

สเปก: `docs/superpowers/specs/2026-12-02-transport-request-sent-status-and-edits-design.md` (root ของ repo)

- **KOLA เก็บสำเนาที่ส่งไปล่าสุดต่อ BL** ใน `shipme_transport_sent` และประวัติใน `shipme_transport_changes`
  - migration: `npm run migrate:transport-sent`
  - ของที่ส่งไปก่อนมีตาราง: `SHIPME_DATABASE_URL=… npm run backfill:transport-sent`
- **คอลัมน์ "สถานะ SHIPME":** ยังไม่ส่ง / ส่ง SHIPME แล้ว (เวลา · ผู้ส่ง) / ส่งแล้ว·มีแก้ (เดิม → ใหม่) / ย้ายวัน
  - ตัวตนของงาน = BL ถ้า BL เดิมมีวันที่ต่าง = ย้ายวัน
- **ส่งการแก้ไข:** ทำตามลำดับ ย้ายวัน → ลบ → เพิ่ม/แก้ (แถวที่เหมือนเดิมไม่ส่ง)
  - ย้ายวันไม่สำเร็จ = ไม่ส่งแถวนั้นที่วันใหม่
  - บันทึกเฉพาะที่ SHIPME ยืนยัน
- **แถว "ไม่อยู่ในชีตวันนี้":** BL ที่ส่งไปแล้วแต่หายจากชีต ขึ้นเฉพาะแท็บที่อ่านได้
  - ถ้าชีตเลื่อนไปวันอื่น = ปุ่ม "ย้ายวันใน SHIPME"
  - นอกนั้น = ติ๊กลบ
- **LINE:** 1 ข้อความต่อการส่ง 1 ครั้ง ผ่าน OA ที่เลือก "ใช้แจ้งตารางขนส่ง" ในหน้า `/master/monitor` เข้ากลุ่มของการ์ด OA นั้น
  - ตอนนี้: ERP - KOLA [TrnRq] → "แจ้งเตือนแพลนลากตู้"
  - แยกจาก OA แจ้งแลก DO
  - ส่งไม่ได้ไม่ทำให้การส่งล้ม (`line_ok`)
  - รูปแบบ: หัวข้อ "แพลนลากตู้ KOLA — อัปเดต" · ส่งโดย / เวลา · วันลากตู้ (ถ้าทั้งชุดเป็นวันเดียว)
    แล้วแยกหมวด 🟢 งานใหม่ (จำนวน BL + ตู้) · ✏️ แก้ไข · 📅 เลื่อนวันลาก · ❌ ยกเลิก — รายการละ "ชิปเปอร์ — BL" + รายละเอียด
  - ท้ายข้อความ = ลิงก์ตารางคัดลอกลงชีต
- **แพลนรวมรายวัน `/tr/plan/<key>`:** ค่าล่าสุดทุก BL ที่ส่งเข้า SHIPME แยกตามวันลากตู้ (ค่าเริ่ม ตั้งแต่เมื่อวาน · `?back=N` ย้อนหลังสูงสุด 31 วัน)
  - ปุ่ม 🔄 รีเฟรช + คัดลอกทั้งวันไปแทนที่ในชีต · แถวสีเหลือง = เปลี่ยนในการส่งครั้งล่าสุดของวันนั้น · แถบแดง = BL ที่ยกเลิก / ย้ายออกจากวันนั้น (ต้องลบออกจากชีต)
  - key = HMAC(SESSION_SECRET) 24 hex — ลิงก์คงที่ เปิดได้ไม่ต้องล็อกอิน (เปลี่ยน SESSION_SECRET = ลิงก์เปลี่ยน)
  - อยู่ท้ายข้อความ LINE ทุกครั้ง (ชุดวันเดียวลิงก์ไปที่วันนั้น `#d-YYYY-MM-DD`) และหัวเมนู ส่ง Transport Request → SHIPME
- **ตารางคัดลอกลงชีต `/tr/<batchId>`:** 1 หน้าต่อการกดส่ง 1 ครั้ง (ลิงก์อยู่ใน LINE · ข้อความผลการส่ง · ประวัติการส่ง)
  - เปิดได้โดยไม่ต้องล็อกอิน (คนในกลุ่ม LINE ไม่มีบัญชี KOLA) — batchId สุ่ม 80 bit · อ่านอย่างเดียว · หมดอายุ 30 วัน · noindex
  - คอลัมน์ตามชีต SHIPME: Customer Name · BL no. / Booking No. · เลขตู้ · น้ำหนักตามเอกสาร (Kg.) · น้ำหนักจริง (Kg.) · เลขท่าเรือ
  - ตู้ละแถว · น้ำหนักตามเอกสาร = `jobs.gross_weight` (น้ำหนักรวมของ BL) ใส่ซ้ำทุกตู้ · น้ำหนักจริงเว้นว่าง
  - แยกตาราง งานใหม่ (ต่อท้ายชีต) / แก้ไข + เลื่อนวันลาก (แก้แถวเดิม) + รายการยกเลิก · ค่า = สำเนาล่าสุดที่ส่งไป SHIPME
  - ปุ่ม "คัดลอก (ต่อท้ายชีต)" ไม่มีหัวตาราง / "คัดลอกพร้อมหัวตาราง" — คัดลอกเป็นทั้ง HTML และแท็บคั่น วางใน Google Sheets / Excel ลงช่องตามคอลัมน์

## SHIPME → KOLA

`GET /api/shipme/doc-status?bl=A&bl=B` พร้อม header `Authorization: Bearer <SHIPME_API_KEY>` (ถามได้ไม่เกิน 300 BL ต่อครั้ง)

```json
{ "ok": true, "items": { "AMP0572751A": { "found": true, "jobNo": "KOLA-2026-0565", "doExchangedAt": "2026-11-24T02:21:25.182Z", "doCompleteAt": "2026-11-25T03:10:00.000Z" },
                         "NOPE1234": { "found": false } } }
```

**การตอบ**
- `doCompleteAt` คือเวลาที่ ANN ย้ายงานไปแถบ **DO Complete** (สายเรืออนุมัติ DO แล้ว) ถ้ายังไม่อนุมัติจะเป็น `null` — **ป้าย ✓ DO ที่ SHIPME และคอลัมน์ DO ในหน้า Transport Request ใช้ค่านี้**
- `doExchangedAt` คือเวลาที่ ANN ส่งชุดแลก DO ให้สายเรือแล้ว (ยังไม่ใช่ว่า DO พร้อม) ถ้ายังไม่ได้ส่งจะเป็น `null`
- คีย์ในคำตอบเป็น BL ตามที่ถามมา ตัดเหลือ A-Z0-9

**การจับคู่ BL**
- ใช้แบบตรงทั้งค่า จาก `jobs.bl_no` หรือตาราง `bls`
- BL แบบ `X(Y)` จับคู่ได้ทั้ง X, Y และค่าเต็ม
- BL ที่ตรงกับหลายงานจะตอบ `found: false`

### ยอดชำระค่าแลก DO (ตารางขนส่ง SHIPME)

`GET /api/shipme/do-payment?bl=A&bl=B` คีย์และขีดจำกัดเดียวกับ doc-status · ส่ง BL ตามที่เขียน (`X(Y)` ได้)

```json
{ "ok": true, "items": { "AMP0572751A": { "found": true, "jobNo": "KOLA-2026-0565", "claimedAt": "2026-11-24T02:21:25.182Z",
    "doAmount": 18400, "charges": [{ "topic": "ค่าแลก DO ล่าช้า", "note": "", "amount": 500, "claimedAt": "2026-11-25T03:00:00.000Z" }] } } }
```

- `doAmount` = ค่า DO ที่ MAY กรอก ส่งเมื่องานตั้งเบิกแล้วเท่านั้น (ยังไม่ตั้งเบิก = `null`)
- `charges` = หัวข้อค่าใช้จ่ายที่ตั้งเบิกแล้ว (ล่าช้า · Demurrage · Detention · ค่าอื่นๆ) **ไม่รวมค่ามัดจำตู้**
- SHIPME จัดเข้าคอลัมน์เอง: แลก DO = ค่า DO + ค่าแลก DO ล่าช้า · DEM = Demurrage · Detention = Detention

## ค่าที่ต้องตั้ง

| ที่ไหน | ตัวแปร | ค่า |
|---|---|---|
| KOLA (production เท่านั้น) | `SHIPME_API_URL` | `https://<โดเมน SHIPME>/api` |
| KOLA (production เท่านั้น) | `SHIPME_SYNC_TOKEN` | ค่าเดียวกับ `KOLA_SYNC_TOKEN` ของ SHIPME |
| SHIPME | `KOLA_SYNC_TOKEN` | `openssl rand -hex 24` |
| SHIPME | `KOLA_SPECIALS_KEY` / `KOLA_SPECIALS_URL` | มีอยู่แล้ว (ใช้ส่งค่าพิเศษ) จึงใช้ถาม doc-status ด้วย |

- ตั้งไม่ครบ = เมนูของ KOLA ขึ้นว่า "ยังไม่ได้ตั้งค่าการเชื่อม SHIPME" และไม่ส่งอะไรออกไป
- ระบบทดสอบ erp-kola-test ไม่ต้องตั้ง

## ถอดออกเมื่อ KOLA ส่งเองได้

ฝั่ง KOLA ลบสิ่งเหล่านี้:
- หน้า `src/app/(app)/nam/transport-request` และ `src/app/(app)/nam/transport-docs` (+ หน้า redirect เดิมใต้ `src/app/(app)/may/`)
- คอมโพเนนต์ `TransportRequestImport` / `TransportDocsUpload`
- `src/lib/actions/transport-request.ts` และ `src/lib/transport-request/ai-read.ts`
- เมนู 2 รายการใน `layout.tsx`
- `src/lib/transport-request/sent.ts` / `sent-store.ts`
- ตาราง `shipme_transport_sent` / `shipme_transport_changes`
- สคริปต์ `migrate-transport-sent.ts` / `backfill-transport-sent.ts`
- setting `lineSetting / transportAccount`

เก็บไว้ใช้ต่อ:
- `doc-status` และ `shipme-client.ts`
- action `kola*` ฝั่ง SHIPME

## แก้งาน KOLA หลังส่งแล้ว — ส่งตามให้ SHIPME ทันที (KOLA เป็นหลัก · 4 ธ.ค. 69)

งานที่อยู่ใน `shipme_transport_sent` แล้ว ถ้าแก้ **เลข BL / เลขตู้** ในงาน KOLA ระบบส่งตามให้ SHIPME เองหลังบันทึก (`src/lib/transport-request/sync.ts`)

- จุดที่ผูก: แก้ข้อมูล BL (`updateBlInfo`) · ส่ง DO ให้ Partner / บันทึก (`saveDoHandoff`) · ADMIN แก้งาน (`adminUpdateJob`) — ทำหลังตอบหน้าเว็บ (`after`)
- กันตกหล่น: เปิดหน้า Transport Request ของวันลากใด ตรวจ BL ที่ส่งไปของวันนั้นกับงาน KOLA ก่อนแสดงทุกครั้ง
- BL เปลี่ยน → SHIPME `kolaTransportRename` (ตารางขนส่ง · แพลนงาน · ไฟล์ใบขน/E-Office · การ์ดงานปล่อย ตามทั้งหมด ค่าใช้จ่ายคงเดิม) แล้ว `kolaTransportPush` แถวล่าสุด
- สำเนาย้ายไป BL ใหม่ · ประวัติเดิมเปลี่ยนเป็น BL ใหม่ (ลิงก์ตารางคัดลอก /tr/<batch> เก่าขึ้นเลขที่ถูก) · ประวัติ "แก้ไข" ใหม่ + ข้อความ LINE แพลนลากตู้ (`เลข BL เดิม → ใหม่` / ตู้)
- ช่องอื่น (วันลาก · ท่า · ชิปเปอร์ · ETA) ยังมาจากชีต Transport Request ตามเดิม
