# Transport Request + ใบขน / E-Office → ERP SHIPME (เมนูชั่วคราวของ Head Officer — เดิมอยู่ MAY)

**สถานะ:** ใช้ระหว่างที่ KOLA ยังส่งแพลนลากตู้และเอกสารตรวจปล่อยให้ SHIPME เองไม่ได้
**ออกแบบ:** `docs/superpowers/specs/2026-11-26-transport-request-to-shipme-design.md` (root ของ repo)

## ภาพรวม

```
KOLA /nam/transport-request ── รอบการส่ง (kolaRoundPush) ──▶ SHIPME kola_plan_rounds ── ทีม SHIPME กด "รับทราบ" ──▶ transport_records
                             └─ รอบการส่ง (kola_receive_round) ─▶ TTN kola_plan_rounds ── Sale KOLA กด "รับทราบ" ───▶ jobs (งานทดสอบ KTEST-)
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

ทุกโหมดใช้ขั้นตอนเดียวกันต่อ: จับคู่งาน KOLA → ตรวจกับ SHIPME → กดส่งครั้งเดียวไปทั้ง SHIPME และ TTN (ดู "รอบการส่ง + ปลายทางรับทราบ")

**คอลัมน์ CUSTOMER / WEIGHT** — ดึงจากคอลัมน์ CUSTOMER และ WEIGHT ของชีต (แสดงอย่างเดียว) · ไปเป็น PIC / Cargo Weight ที่ ERP TTN · SHIPME ไม่ใช้
แถวจากรูป / ข้อความที่ไม่มีสองคอลัมน์นี้ = ไม่รู้ค่า (ไม่นับเป็นการแก้ และไม่ทับค่าที่ส่งไปแล้ว)

## KOLA → SHIPME

- เรียกด้วย `POST {SHIPME_API_URL}` และส่ง body JSON `{ action, token: SHIPME_SYNC_TOKEN, ... }`
- client อยู่ที่ `src/lib/shipme-client.ts`

| action | body | คืน |
|---|---|---|
| `kolaRoundPush` | `roundId` (batchId), `sentAt`, `sentBy`, `ops[]` (`action` add\|edit\|move\|remove, `bl`, `prevBl?`, `source`, `transportDate`, `fromDate`, `fields`, `customer`, `boxes`, `row?` แบบเดียวกับแถวของ kolaTransportPush) | `{ok, status}` (`pending` = รอรับทราบ · `acked`) · ส่งซ้ำ id เดิมได้ |
| `kolaRoundStatus` | `ids[]` | `{ok, rounds[]}` (`id, status, ackedAt, ackedBy, summary`) |
| `kolaTransportPush` (ใช้เฉพาะ "ตรวจกับ SHIPME" `commit: false`) | `source` (MAESOT FREEZONE \| TRANSIT), `rows[]` (`line, transportDate, customer, quantity, bl, containers` (คั่นด้วย `,`), `vessel` (SHIPLINE), `vesselName`, `port`), `commit`, `sentBy` | `{ok, preview[], summary, committed}` (เหมือนปุ่ม "📥 รับ Transport Request" ของ SHIPME) |
| `kolaDocUploadUrl` | `bl, kind (DECL\|EOFFICE), fileName (.pdf), size (≤ 20MB)` | `{ok, storageKey, signedUrl}` |
| `kolaDocRegister` | `storageKey, bl, kind, fileName, size, kolaJobId, declarationNo, sentBy` | `{ok, id}` |
| `kolaDocList` | `limit` (≤ 50) | `{ok, rows[]}` (มี `url` เปิดไฟล์ 1 ชม.) |
| `kolaDocDelete` | `id` | `{ok}` |

`kolaTransportMove` / `kolaTransportRemove` / `kolaTransportRename` (มีผลทันที) ยังอยู่ฝั่ง SHIPME แต่ KOLA เลิกเรียกแล้วตั้งแต่ 7 ธ.ค. 69 — การเปลี่ยนแพลนทั้งหมดไปเป็นรอบการส่ง

**ส่งซ้ำและอัปไฟล์ซ้ำ**
- ส่งแถวที่มี BL และวันที่ TRANSPORT เดิม จะอัปเดตแถวเดิม
- อัปไฟล์ของ BL และประเภทเดิม ไฟล์ใหม่จะเป็นไฟล์ปัจจุบัน ไฟล์เก่ายังเก็บไว้

## รอบการส่ง + ปลายทางรับทราบ (KOLA เป็นหลัก · 7 ธ.ค. 69)

ผู้ใช้กำหนด: เมื่อแพลนเพิ่ม / ลด ไม่ต้องมากดปรับที่ SHIPME และ TTN ทีละที่ — KOLA เก็บรายการที่ส่งแต่ละรอบ ปลายทางกด **รับทราบ** แล้วระบบปลายทางปรับแพลนให้เหมือน KOLA + แจ้งกลุ่ม LINE

1. **กดส่ง 1 ครั้ง = 1 รอบ** (`batchId` `TRB-…`) — เทียบแถวในหน้ากับสำเนาแพลนของ KOLA ได้รายการ เพิ่ม · แก้ · ย้ายวัน · ลด (แถวที่เหมือนเดิมไม่ส่ง)
2. **บันทึกที่ KOLA ก่อน** ใน transaction เดียว (`recordChanges`): สำเนา `shipme_transport_sent` + ประวัติ `shipme_transport_changes` + รายการของแต่ละปลายทาง `transport_rounds`
   - migration: `npm run migrate:transport-rounds` (ตาราง `transport_rounds` + คอลัมน์ `sheet_customer` / `weight_kg` ในสำเนา) — **ต้องรันก่อน deploy** ไม่งั้นกดส่งแล้วขึ้น "บันทึกรอบการส่งไม่สำเร็จ"
3. **ส่งรอบไปรอที่ปลายทาง** (`deliverQueued`): SHIPME `kolaRoundPush` · TTN `kola_receive_round` — แพลนปลายทาง**ยังไม่เปลี่ยน**
   - รอบเก่าต้องถึงก่อนรอบใหม่เสมอ (ปลายทางทำตามลำดับ) — ส่งไม่ถึง = สถานะ "ส่งไม่ถึง" รอบถัดไปของปลายทางนั้นรอ · ระบบส่งใหม่ให้เองทุกครั้งที่เปิดหน้านี้ / กด "↻ ตรวจสถานะรับทราบ"
   - แต่ละปลายทางได้เฉพาะรายการที่เกี่ยวกับตัวเอง: แก้เฉพาะ CUSTOMER / WEIGHT ไม่ไป SHIPME · แก้ไฟล์งาน / จำนวนตู้ไม่ไป TTN · BL ที่ยังไม่มีเลขตู้ยังไม่ไป TTN (TTN รับตู้ละแถว — มีเลขตู้เมื่อไรไปเป็นรายการ "แก้")
4. **แจ้งกลุ่ม LINE** พร้อมบรรทัด `⏳ รอกด "รับทราบ" ที่ ERP SHIPME · ERP TTN เพื่อปรับแพลนตามนี้`
5. **ปลายทางกดรับทราบ** → ระบบปลายทางปรับตามทุกรอบที่ค้าง เรียงตามเวลาที่ KOLA ส่ง
   - **SHIPME** (เมนูแพลนงาน · ผู้จัดการ / admin · แถบ "📨 แพลนจาก ERP KOLA รอรับทราบ"): ย้ายวัน = `planReschedule` (ค่าใช้จ่ายตามไป) · เพิ่ม/แก้ = ตรรกะเดียวกับ "📥 รับ Transport Request" · ลด = ลบแถวที่ KOLA ส่งมา
     แถวที่กรอกค่าใช้จ่าย / หมายเหตุ / วันส่งเอกสารแล้ว **ทีม SHIPME ติ๊กยืนยันเองจึงลบ** (ไม่ติ๊ก = คงแถวไว้ และรายงานกลับ) · แก้เลข BL = เปลี่ยนเลข BL ทุกที่ (`renameBl`)
   - **TTN** (หน้า Sale KOLA · บทบาท sale_kola / admin · แถบ "แพลนจาก ERP KOLA รอรับทราบ"): เพิ่ม/แก้/ย้ายวัน = กติกาเดียวกับ `kola_receive_plan` · ลด BL หรือตู้ที่เอาออกจาก BL = ยกเลิกงาน (งานที่ส่งบัญชีแล้วไม่ยกเลิก) · งานที่รอบของ KOLA เคยยกเลิกแล้ว KOLA ส่งกลับมา = เปิดงานกลับ
     งานที่ TTN จากเมนูนี้ยังเป็น**งานทดสอบ** (`source_ref` `KTEST-…` · ป้าย "ทดสอบ") เหมือนเมนู ทดสอบส่งแพลน → ERP TTN — รอบของงานทดสอบไม่แตะงานจากการสั่งลากจริง
6. **KOLA ถามสถานะกลับ** (`refreshAcks`: `kolaRoundStatus` / `kola_round_status`) — ประวัติรอบการส่งแสดง `SHIPME รับทราบแล้ว 7/12 14:05` · ใครรับทราบ · สรุปสิ่งที่ปลายทางปรับ · แถวในตารางที่ปลายทางยังไม่รับทราบติด `⏳ รอรับทราบ: SHIPME · TTN`

โค้ด: `src/lib/transport-request/rounds.ts` (รายการของรอบ — ฟังก์ชันล้วน) · `round-send.ts` (บันทึก → ส่ง → LINE) · `round-store.ts` (ส่ง / ถามสถานะ) · `sent-store.ts` (`recordChanges`) · ทดสอบ `tests/transport-rounds.ts`
ฝั่งปลายทาง: SHIPME `src/lib/kola-rounds.ts` + `public/kola-rounds.js` + migration `0033_kola_plan_rounds` · TTN `supabase/migrations/2026120715_kola_rounds.sql` + `public/js/pages/sale-jobs.js`

**ลำดับการขึ้นระบบ:** SHIPME (`npm run db:migrate` + deploy) และ TTN (`npm run db:apply supabase/migrations/2026120715_kola_rounds.sql` + deploy) **ก่อน** → KOLA `npm run migrate:transport-rounds` → deploy KOLA
KOLA ขึ้นก่อนปลายทาง = รอบขึ้น "ส่งไม่ถึง" ค้างไว้ (ไม่หาย) พอปลายทางขึ้นแล้วเปิดหน้าเมนูอีกครั้งระบบส่งให้เอง

## สถานะส่งแล้ว + แก้ไขหลังส่ง

สเปก: `docs/superpowers/specs/2026-12-02-transport-request-sent-status-and-edits-design.md` (root ของ repo)

- **KOLA เก็บสำเนาที่ส่งไปล่าสุดต่อ BL** ใน `shipme_transport_sent` และประวัติใน `shipme_transport_changes`
  - migration: `npm run migrate:transport-sent` แล้ว `npm run migrate:transport-rounds`
  - ของที่ส่งไปก่อนมีตาราง: `SHIPME_DATABASE_URL=… npm run backfill:transport-sent`
- **คอลัมน์ "สถานะส่ง":** ยังไม่ส่ง / ส่งแล้ว (เวลา · ผู้ส่ง · ปลายทางที่ยังรอรับทราบ) / ส่งแล้ว·มีแก้ (เดิม → ใหม่) / ย้ายวัน
  - ตัวตนของงาน = BL ถ้า BL เดิมมีวันที่ต่าง = ย้ายวัน
- **ส่งการแก้ไข:** ทุกอย่างที่ต่างจากสำเนาไปเป็นรอบเดียว (แถวที่เหมือนเดิม / ผิดพลาดไม่ส่ง) — ปลายทางทำตามลำดับ ย้ายวัน → เพิ่ม/แก้ ต่อ BL
  - ย้ายวันที่ SHIPME ไม่สำเร็จด้วยเหตุอื่นที่ไม่ใช่ "ไม่พบแถววันเดิม" = ไม่บันทึกแถวนั้นที่วันใหม่ (กัน BL ซ้ำ 2 วัน) และรายงานกลับในสรุปของรอบ
- **แถว "ไม่อยู่ในชีตวันนี้":** BL ที่ส่งไปแล้วของวันนั้นแต่หายจากชีต ขึ้นเฉพาะแท็บที่อ่านได้
  - ถ้าชีตเลื่อนไปวันอื่น = ใส่เป็น "ย้ายวัน" ให้เองตอนดึงชีต
  - นอกนั้น = **ติ๊ก "ลดออกจากแพลน" ให้เอง** (เอาติ๊กออกได้ก่อนส่ง ถ้ายังต้องลาก) — เฉพาะวันที่เคยกดส่งแล้ว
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
- `src/lib/transport-request/sent.ts` / `sent-store.ts` / `rounds.ts` / `round-send.ts` / `round-store.ts` / `sync.ts` · `src/lib/ttn-plan-rows.ts`
- ตาราง `shipme_transport_sent` / `shipme_transport_changes` / `transport_rounds`
- สคริปต์ `migrate-transport-sent.ts` / `migrate-transport-rounds.ts` / `backfill-transport-sent.ts`
- setting `lineSetting / transportAccount`

เก็บไว้ใช้ต่อ:
- `doc-status` และ `shipme-client.ts`
- action `kola*` ฝั่ง SHIPME

## แก้งาน KOLA หลังส่งแล้ว — ส่งรอบตามให้เอง (KOLA เป็นหลัก · 4 ธ.ค. 69 · เป็นรอบตั้งแต่ 7 ธ.ค. 69)

งานที่อยู่ใน `shipme_transport_sent` แล้ว ถ้าแก้ **เลข BL / เลขตู้** ในงาน KOLA ระบบบันทึกเป็นรอบการส่งและส่งไปรอที่ SHIPME + TTN เองหลังบันทึก (`src/lib/transport-request/sync.ts`) — ปลายทางเปลี่ยนเมื่อกดรับทราบเหมือนรอบอื่น

- จุดที่ผูก: แก้ข้อมูล BL (`updateBlInfo`) · ส่ง DO ให้ Partner / บันทึก (`saveDoHandoff`) · ADMIN แก้งาน (`adminUpdateJob`) — ทำหลังตอบหน้าเว็บ (`after`)
- กันตกหล่น: เปิดหน้า Transport Request ของวันลากใด ตรวจ BL ที่ส่งไปของวันนั้นกับงาน KOLA ก่อนแสดงทุกครั้ง
- BL เปลี่ยน → รายการ "แก้" ที่บอกเลข BL เดิม (`prevBl`) — ตอนรับทราบ SHIPME เปลี่ยนเลข BL ทุกที่ (ตารางขนส่ง · แพลนงาน · ไฟล์ใบขน/E-Office · การ์ดงานปล่อย ค่าใช้จ่ายคงเดิม) แล้วบันทึกแถวล่าสุด · TTN ใช้งานเดิมของตู้นั้น (ไม่เปิดงานซ้ำ)
- สำเนาย้ายไป BL ใหม่ · ประวัติเดิมเปลี่ยนเป็น BL ใหม่ (ลิงก์ตารางคัดลอก /tr/<batch> เก่าขึ้นเลขที่ถูก) · ประวัติ "แก้ไข" ใหม่ + ข้อความ LINE แพลนลากตู้ (`เลข BL เดิม → ใหม่` / ตู้)
- ช่องอื่น (วันลาก · ท่า · ชิปเปอร์ · ETA) ยังมาจากชีต Transport Request ตามเดิม
