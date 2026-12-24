# Transport Request + ใบขน / E-Office → ERP SHIPME (เมนูชั่วคราวของ Head Officer — เดิมอยู่ MAY)

**สถานะ:** ใช้ระหว่างที่ KOLA ยังส่งแพลนลากตู้และเอกสารตรวจปล่อยให้ SHIPME เองไม่ได้
**ออกแบบ:** `docs/superpowers/specs/2026-11-26-transport-request-to-shipme-design.md` (root ของ repo)

## ภาพรวม

```
KOLA /nam/transport-request ── ส่งเข้าหน้ากลาง (Waiting) ──▶ KOLA /tr/plan/<key>  หน้ากลาง ดูร่วมกัน KOLA · SHIPME · TTN  (Web push ทุกอัปเดต)
                                                             │ Head Officer กด Confirm / Request Cancellation
                                                             ├─ รอบการส่ง (kolaRoundPush) ─────▶ SHIPME kola_plan_rounds ── ทีม SHIPME กด "รับทราบ" ──▶ transport_records
                                                             └─ รอบการส่ง (kola_receive_round) ─▶ TTN kola_plan_rounds ── Sale KOLA กด "รับทราบ" ───▶ jobs (งานทดสอบ KTEST-)
                                    SHIPME / TTN ── POST /api/tr/poke (สะกิดหลังรับทราบ) ──▶ KOLA ถามสถานะ + แจ้ง Web push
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

ทุกโหมดใช้ขั้นตอนเดียวกันต่อ: จับคู่งาน KOLA → ตรวจกับ SHIPME → กด **ส่งเข้าหน้าแพลนกลาง** (เข้าเป็น **Waiting** — ยังไม่ส่ง SHIPME / TTN ไม่แจ้ง LINE) → Head Officer กด **Confirm** ที่หน้ากลางเมื่อชุดนั้นพร้อมจริง แพลนจึงไปทั้ง SHIPME และ TTN (ดู "หน้ากลางแพลนลากตู้" และ "รอบการส่ง + ปลายทางรับทราบ")

**คอลัมน์ CUSTOMER / WEIGHT** — ดึงจากคอลัมน์ CUSTOMER และ WEIGHT ของชีต (แสดงอย่างเดียว) · ไปเป็น PIC / Cargo Weight ที่ ERP TTN · SHIPME ไม่ใช้
แถวจากรูป / ข้อความที่ไม่มีสองคอลัมน์นี้ = ไม่รู้ค่า (ไม่นับเป็นการแก้ และไม่ทับค่าที่ส่งไปแล้ว)

## KOLA → SHIPME

- เรียกด้วย `POST {SHIPME_API_URL}` และส่ง body JSON `{ action, token: SHIPME_SYNC_TOKEN, ... }`
- client อยู่ที่ `src/lib/shipme-client.ts`

| action | body | คืน |
|---|---|---|
| `kolaRoundPush` | `roundId` (batchId), `sentAt`, `sentBy`, `ops[]` (`action` add\|edit\|move\|remove, `bl`, `prevBl?`, `source`, `transportDate`, `fromDate`, `fields`, `customer`, `boxes`, `row?` แบบเดียวกับแถวของ kolaTransportPush) | `{ok, status}` (`pending` = รอรับทราบ · `acked`) · ส่งซ้ำ id เดิมได้ |
| `kolaRoundStatus` | `ids[]` | `{ok, rounds[]}` (`id, status, ackedAt, ackedBy, summary`) |
| `kolaCarryEvents` | — | `{ok, events[]}` ตู้ตกค้าง / ยกเลิกตกค้างที่ KOLA ยังไม่เคยรายงานกลับ (`id, kind, refId, bl, fromDate, toDate, reason, by, at, boxes, carry`) |
| `kolaCarryStatus` | `items[]` (`id, kola, ttn` — `{state, by, at, detail}`) | `{ok, saved}` |
| `kolaTransportPush` (ใช้เฉพาะ "ตรวจกับ SHIPME" `commit: false`) | `source` (MAESOT FREEZONE \| TRANSIT), `rows[]` (`line, transportDate, customer, quantity, bl, containers` (คั่นด้วย `,`), `vessel` (SHIPLINE), `vesselName`, `port`), `commit`, `sentBy` | `{ok, preview[], summary, committed}` (เหมือนปุ่ม "📥 รับ Transport Request" ของ SHIPME) |
| `kolaDocUploadUrl` | `bl, kind (DECL\|EOFFICE), fileName (.pdf), size (≤ 20MB)` | `{ok, storageKey, signedUrl}` |
| `kolaDocRegister` | `storageKey, bl, kind, fileName, size, kolaJobId, declarationNo, sentBy` | `{ok, id}` |
| `kolaDocList` | `limit` (≤ 50) | `{ok, rows[]}` (มี `url` เปิดไฟล์ 1 ชม.) |
| `kolaDocDelete` | `id` | `{ok}` |

`kolaTransportMove` / `kolaTransportRemove` / `kolaTransportRename` (มีผลทันที) ยังอยู่ฝั่ง SHIPME แต่ KOLA เลิกเรียกแล้วตั้งแต่ 7 ธ.ค. 69 — การเปลี่ยนแพลนทั้งหมดไปเป็นรอบการส่ง

**ส่งซ้ำและอัปไฟล์ซ้ำ**
- ส่งแถวที่มี BL และวันที่ TRANSPORT เดิม จะอัปเดตแถวเดิม
- อัปไฟล์ของ BL และประเภทเดิม ไฟล์ใหม่จะเป็นไฟล์ปัจจุบัน ไฟล์เก่ายังเก็บไว้

## หน้ากลางแพลนลากตู้ `/tr/plan/<key>` (8 ธ.ค. 69)

สเปก: `docs/superpowers/specs/2026-12-08-plan-hub-design.md` (root ของ repo) — หน้าเดียวที่ ERP KOLA · ERP SHIPME · ERP TTN ดูร่วมกัน และเป็น**ทางเดียว**ที่แพลนไปถึง SHIPME / TTN

| สถานะ | ความหมาย | ไปปลายทางหรือยัง |
|---|---|---|
| **Waiting** | เข้ามาจากเมนูส่ง Transport Request — ให้ทุกฝ่ายเตรียมการล่วงหน้า | ยังไม่ส่ง · ลบได้เสมอ (ไม่ต้องขอยกเลิก) |
| **Confirmed** | Head Officer ของ KOLA ยืนยันว่าชุดนี้พร้อมจริง | ส่งรอบไปรอที่ SHIPME + TTN (ปลายทางกดรับทราบ แพลนจึงเปลี่ยน) |
| **Request Cancellation** | ขอให้ทั้งสองระบบยกเลิกชุดที่ Confirmed ไปแล้ว (ใส่เหตุผลได้ ≤ 200 ตัวอักษร) | ส่งรอบ "ลด" · **ถอนคำขอไม่ได้** · ทั้งสองระบบยืนยันครบ = BL หายจากรายการของวันนั้น แล้วจึงส่ง BL นี้เข้ามาใหม่ได้ |

- **ค่าในตารางแก้ที่หน้ากลางไม่ได้** — แก้ที่ชีต Transport Request / งาน KOLA แล้วส่งผ่านเมนู · การแก้ของ BL ที่ Confirmed แล้วขึ้นเป็น `✏️ แก้ไขรอคอนเฟิร์ม` (ช่องที่เปลี่ยนถูกไฮไลต์) ไปปลายทางเมื่อกด Confirm อีกครั้ง
- **แสดงทีละวัน:** เปิดหน้า = **พรุ่งนี้** เสมอ (โหลดใหม่ก็กลับมาพรุ่งนี้) · ปุ่มเลือกวันด้านบน `วันนี้` / `พรุ่งนี้` / `2 วันหน้า` (บอกจำนวน BL · ตู้ของวันนั้น) · วันอื่นที่มีแพลน (เมื่อวาน / ไกลกว่า 2 วัน / ย้อนหลัง) อยู่ในรายการ `วันอื่น…` ซึ่งขึ้นเฉพาะเมื่อมี · ลิงก์ `#d-YYYY-MM-DD` (จากการแจ้งเตือน) เปิดวันนั้นแล้วลบ hash ออก · ค้นหาแล้วเจอในวันอื่น = ขึ้นปุ่มพาไปวันนั้น · ตารางกว้างเต็มหน้าจอ
- **สองมุมมอง:** รายชุด BL (กด `▸ N ตู้` ขยายดูเลขตู้ + น้ำหนักเฉลี่ยต่อตู้ · ขยาย / หุบทั้งหมด) · รายตู้ (ตู้ละแถว น้ำหนัก = น้ำหนักรวมตามเอกสารเฉลี่ยตามจำนวนตู้) — เบราว์เซอร์จำมุมมองล่าสุด
- **คอลัมน์ (16):** ชนิดงาน (MSFZ / TRANSIT) · PIC (คอลัมน์ CUSTOMER ของชีต) · ETA · SHIPPER · BL NO. · ชนิดสินค้า (`jobs.product`) · จำนวนตู้ · เลขตู้ · น้ำหนักรวมตามเอกสาร (Kg.) · SHIPLINE · Port · PORT OF DISCHARGE (ท่าของงาน KOLA แสดงเป็นรหัสสั้น เช่น `LCH` — `podShort`: ชื่อย่อของ master ถ้ามี › UN/LOCODE ตัดรหัสประเทศ `THLCH` → `LCH` › ชื่อท่า · TTN ได้รหัสสั้นเดียวกัน) · ปลายทาง (งาน MSFZ = MSFZ เสมอ · TRANSIT = "ท่าส่งออก" ของชีต) · DO · E-OFFICE · สถานะ
- **คัดลอก** (หัวตารางของวันที่เปิดอยู่ · ตามตัวกรองที่เลือก · HTML + แท็บคั่น วางใน Google Sheets / Excel ลงช่องตามคอลัมน์):
  - `📋 คัดลอก (ต่อท้ายชีต)` — แบบ 6 คอลัมน์ของชีต SHIPME เหมือนหน้า `/tr/<batchId>` (Customer Name · BL · เลขตู้ · น้ำหนักตามเอกสาร · น้ำหนักจริง (ว่าง) · เลขท่าเรือ) ตู้ละแถว ไม่มีหัวตาราง · **ไม่รวม BL ที่ Request Cancellation** · น้ำหนักตามเอกสาร = น้ำหนักรวมของ BL **เฉลี่ยตามจำนวนตู้ในชุด** ปัดเป็นกิโลกรัม (เท่ากับมุมมองรายตู้ — หน้า `/tr/<batchId>` ยังใส่น้ำหนักรวมซ้ำทุกตู้) · BL ที่ยังไม่มีเลขตู้ = 1 แถว น้ำหนักรวมทั้ง BL (`hubAppendRows`)
  - ปุ่ม `คัดลอกตาราง` / `คัดลอกตารางพร้อมหัว` (16 คอลัมน์) **เอาออกแล้ว** (ผู้ใช้กำหนด 13 ธ.ค. 69) — ฟังก์ชัน `hubTsv` / `hubHtml` ยังอยู่ใน `hub-copy.ts`
- **สีแถว** (13 ธ.ค. 69): Waiting = **เหลือง** · Request Cancellation = **แดง** · Confirmed = ขาว — เลิกไฮไลต์ "แถวที่อัปเดตล่าสุดของวัน" แล้ว · ช่องที่มีแก้ไขรอคอนเฟิร์มยังเป็นสีส้ม
- **สิทธิ์:** ดู / คัดลอก / เปิดการแจ้งเตือน = ทุกคนที่มีลิงก์ (ไม่ต้องล็อกอิน) · ปุ่ม Confirm / ลบ / ขอยกเลิก = เฉพาะ Head Officer ของ KOLA (NAMKANG · ADMIN) ที่ล็อกอิน — ตรวจ session กับฐานข้อมูลทุกครั้งที่กด (`requireActiveSession`) · ลิงก์ "เข้าสู่ระบบ KOLA เพื่อ Confirm" พากลับมาหน้ากลางหลังล็อกอิน (`/login?next=` รับเฉพาะทาง `/tr/plan/<key>`)
- **ตู้ตกค้าง (23 ธ.ค. 69) — กดที่ ERP SHIPME ที่เดียว:** แพลนงาน SHIPME → ปุ่ม `🟠 ตกค้าง` ที่แถว BL (วันใหม่ + เหตุผล · ทั้ง BL) แพลน SHIPME ย้ายทันที แล้วสะกิด `/api/tr/poke`
  - KOLA ดึง `kolaCarryEvents` ทุกครั้งที่ตามรอบ (`shipme-carry-store.pullCarries` · ตาราง `shipme_carries` คีย์ = id ของ SHIPME จึงไม่ซ้ำ) → เกิดรอบส่งต่อ ERP TTN ทันทีโดยไม่รอ KOLA + Web push
  - หน้ากลางขึ้นแถบ "SHIPME แจ้งตกค้าง" ให้ Head Officer กด `รับทราบและปรับแพลน` → วันของแถวย้าย การแก้ไขที่รอคอนเฟิร์มยังรออยู่ · ก่อนรับทราบ BL นั้น Confirm / ขอยกเลิกไม่ได้ (รอบที่ใช้วันเก่าจะพา TTN ย้อนกลับ)
  - รายงานกลับด้วย `kolaCarryStatus` ว่า KOLA / TTN รับทราบแล้ว · BL ที่ไม่ได้ Confirmed ในหน้ากลาง = ไม่ส่ง TTN และรายงานว่าไม่มี
  - วันใหม่: แถวส้มบนสุด "ตกค้างจาก 23/12 · เหตุผล" · วันเดิม: แถวเทาทึบ "ตกค้าง → ลากอีกที 24/12 · เหตุผล" ไม่นับยอด ไม่คัดลอก · ยกเลิกตกค้างก็กดที่ SHIPME
  - ชีตยังเป็นวันเดิม ดึงซ้ำ = ใช้วันของหน้ากลาง ไม่พา BL ย้อนกลับ
  - รายการของ TTN: `move` + `carry { count, first, from, reason, log[{from,to,reason}] }` (count 0 = ไม่ตกค้างแล้ว · log = แถวทึบของวันเดิมใน Transport plan) — TTN ย้ายวันได้แม้ยืนยันแพลนวันเดิมแล้ว คนขับ ค่าขนส่ง และบัญชีตามไปวันใหม่ (เอาคนขับออกเฉพาะที่มีงานอื่น / ลาในวันใหม่ แล้วบอกชื่อในผลรับทราบ) ตู้ที่รับไปแล้วไม่ย้าย
- **กดซ้อนกัน:** สองคนกด Confirm / ขอยกเลิก BL เดียวกันพร้อมกัน = คนที่สองได้ "สถานะเปลี่ยนไปแล้ว — รีเฟรชแล้วลองใหม่" เกิดรอบเดียว (`recordChanges` ตรวจสถานะตอนเขียน)
- **ปลายทางได้อะไร:** SHIPME = ช่องเดิมที่แพลนงานของ SHIPME ใช้ · TTN = ทุกอย่างยกเว้นสถานะ DO / E-OFFICE (เพิ่ม ชนิดสินค้า · PORT OF DISCHARGE · ปลายทาง) — งานที่ TTN ยังเป็นงานทดสอบ `KTEST-`
- **Web push:** ปุ่ม `🔔 เปิดการแจ้งเตือน` ที่หัวหน้า (ต่อเครื่อง / ต่อเบราว์เซอร์ · ทุกคนได้ทุกอัปเดต) — แจ้งเมื่อ มี BL เข้า / แก้ / ลบ · Confirm · ขอยกเลิก · ปลายทางรับทราบ · ส่งไม่ถึงปลายทาง · กดแจ้งเตือน = เปิดหน้ากลางที่วันนั้น
  - iPhone / iPad: ต้องกดแชร์ → "เพิ่มไปยังหน้าจอโฮม" แล้วเปิดจากไอคอนก่อน จึงเปิดการแจ้งเตือนได้ (ข้อจำกัดของ iOS)
  - ผู้รับเก็บใน `plan_push_subscriptions` · ปลายทางที่หมดอายุถูกลบเอง · ส่ง push ไม่ได้ไม่ทำให้ Confirm ล้ม
  - **ปุ่ม `✅ รับทราบและปรับแพลน` บนการแจ้งเตือน** (13 ธ.ค. 69) — แจ้งเตือน Confirm / ขอยกเลิกที่ปลายทางได้รับรอบแล้วมีปุ่มนี้ (`PushMsg.ack`) · กดแล้วปรับแพลนทั้ง SHIPME และ TTN ทันที ไม่ต้องไปกดซ้ำที่เมนูแพลนงาน (SHIPME) / หน้า Sale KOLA (TTN) · ผลขึ้นเป็นแจ้งเตือนอีกอัน — ดู "รับทราบจากหน้ากลาง" ด้านล่าง
  - เปิดการแจ้งเตือนครั้งแรกถามชื่อ (เก็บในเครื่อง: localStorage + Cache Storage ให้ service worker อ่าน — `lib/push/plan-name.ts`) ใช้เป็นชื่อผู้รับทราบ
  - iPhone / iPad ไม่มีปุ่มบนการแจ้งเตือน (ข้อจำกัดของ iOS) — กดแจ้งเตือนเปิดหน้ากลาง แล้วกดที่แถบ `📨 รอรับทราบ`
- **ลิงก์:** key = HMAC(SESSION_SECRET) 24 hex — คงที่ (เปลี่ยน SESSION_SECRET = ลิงก์เปลี่ยน) · ค่าเริ่มแสดงตั้งแต่เมื่อวาน · `?back=N` ย้อนหลังสูงสุด 31 วัน · หน้าโหลดใหม่เองทุก 60 วินาทีเมื่อไม่มีแถวที่ติ๊กค้าง
- **ตามรอบการส่ง** (`syncRounds`) ทุกครั้งที่เปิดหน้ากลาง (เว้น 10 วินาที) / ปลายทางสะกิด / เปิดประวัติในเมนู: ส่งรอบที่ค้าง → ถามการรับทราบ → ลบ BL ที่ยกเลิกครบ → แจ้ง Web push

- **รับทราบจากหน้ากลาง** (ผู้ใช้กำหนด 13 ธ.ค. 69 · `hub-ack.ackAll`): แถบ `📨 รอรับทราบ: SHIPME n รอบ · TTN n รอบ` + ปุ่ม `✅ รับทราบและปรับแพลน` ที่หัวหน้ากลาง (ปุ่มเดียวกับบนการแจ้งเตือน → `POST /api/tr/ack { key, by }`)
  - **ใครกดได้:** ทุกคนที่ได้รับการแจ้งเตือน / มีลิงก์หน้ากลาง ไม่ต้องล็อกอิน (ผู้ใช้เลือก) · กดครั้งเดียว = ปรับทั้งสองระบบ · ผู้รับทราบที่ปลายทาง = `<ชื่อที่ตั้งในเครื่อง> (หน้ากลาง KOLA)`
  - ลำดับ: ส่งรอบที่ค้าง → รับทราบเฉพาะรอบที่ปลายทางได้รับแล้ว (SHIPME `kolaRoundAckFromKola` · TTN `kola_round_ack_by_key` — ทั้งคู่ยืนยันตัวด้วยกุญแจเชื่อมของ KOLA) → ถามสถานะกลับ (แจ้ง Web push "รับทราบแล้ว" ทุกเครื่อง) → ลบ BL ที่ยกเลิกครบ
  - SHIPME: แถวที่กรอกค่าใช้จ่าย / หมายเหตุ / วันส่งเอกสารแล้ว **คงไว้เสมอ** (ผู้ใช้เลือก — ไม่มีช่องติ๊กยืนยันบนการแจ้งเตือน) รายงานเป็น "คงไว้" ต้องการลบให้ลบเองที่ SHIPME · TTN: กติกาเดิม (งานที่ส่งบัญชีแล้วไม่ยกเลิก)
  - ปุ่มเดิมที่ SHIPME / TTN ยังใช้ได้ตามเดิม · สองคนกดพร้อมกันไม่ปรับซ้ำ (ปลายทางปิดรอบแบบมีเงื่อนไข)

โค้ด: `src/app/tr/plan/[key]/page.tsx` · `src/components/PlanHub.tsx` / `PlanPushButton.tsx` / `PlanAckBar.tsx` · `src/lib/transport-request/hub-ack.ts` · `src/app/api/tr/ack` · `src/lib/actions/plan-hub.ts` (ด่านสิทธิ์) → `src/lib/transport-request/hub-actions.ts` (Confirm / ลบ / ขอยกเลิก) · `hub.ts` (กติกาสถานะ — ฟังก์ชันล้วน) · `hub-store.ts` · `hub-board.ts` / `hub-copy.ts` (ข้อมูลรายวัน + แถวคัดลอก) · `hub-text.ts` + `src/lib/push/` (ข้อความ + ส่ง Web push) · `public/plan-sw.js` · `src/app/api/tr/push` / `poke`
ทดสอบ: `npm run test:transport` · `PLAN_HUB_TEST_DB=1 npm run test:plan-hub-db` (ต้องชี้ฐานทดสอบ)

## รอบการส่ง + ปลายทางรับทราบ (KOLA เป็นหลัก · 7 ธ.ค. 69)

ผู้ใช้กำหนด: เมื่อแพลนเพิ่ม / ลด ไม่ต้องมากดปรับที่ SHIPME และ TTN ทีละที่ — KOLA เก็บรายการที่ส่งแต่ละรอบ ปลายทางกด **รับทราบ** แล้วระบบปลายทางปรับแพลนให้เหมือน KOLA + แจ้ง Web push ของหน้ากลาง (เดิมแจ้งกลุ่ม LINE)

1. **กด Confirm หรือ Request Cancellation ที่หน้ากลาง 1 ครั้ง = 1 รอบ** (`batchId` `TRB-…`) — Confirm: BL ที่ Waiting = เพิ่ม · BL ที่มีแก้ไขรอคอนเฟิร์ม = แก้ / ย้ายวัน · Request Cancellation = ลด (พร้อมเหตุผลถ้ากรอก) · **เมนูส่ง Transport Request ไม่สร้างรอบแล้ว** (8 ธ.ค. 69)
2. **บันทึกที่ KOLA ก่อน** ใน transaction เดียว (`recordChanges`): สำเนา `shipme_transport_sent` + ประวัติ `shipme_transport_changes` + รายการของแต่ละปลายทาง `transport_rounds`
   - migration: `npm run migrate:transport-rounds` (ตาราง `transport_rounds` + คอลัมน์ `sheet_customer` / `weight_kg` ในสำเนา) — **ต้องรันก่อน deploy** ไม่งั้นกดส่งแล้วขึ้น "บันทึกรอบการส่งไม่สำเร็จ"
3. **ส่งรอบไปรอที่ปลายทาง** (`deliverQueued`): SHIPME `kolaRoundPush` · TTN `kola_receive_round` — แพลนปลายทาง**ยังไม่เปลี่ยน**
   - รอบเก่าต้องถึงก่อนรอบใหม่เสมอ (ปลายทางทำตามลำดับ) — ส่งไม่ถึง = สถานะ "ส่งไม่ถึง" รอบถัดไปของปลายทางนั้นรอ · ระบบส่งใหม่ให้เองทุกครั้งที่เปิดหน้านี้ / กด "↻ ตรวจสถานะรับทราบ"
   - แต่ละปลายทางได้เฉพาะรายการที่เกี่ยวกับตัวเอง: แก้เฉพาะ CUSTOMER / WEIGHT ไม่ไป SHIPME · แก้ไฟล์งาน / จำนวนตู้ไม่ไป TTN · BL ที่ยังไม่มีเลขตู้ยังไม่ไป TTN (TTN รับตู้ละแถว — มีเลขตู้เมื่อไรไปเป็นรายการ "แก้")
4. **แจ้ง Web push** ถึงทุกเครื่องที่เปิดการแจ้งเตือนที่หน้ากลาง — บอกจำนวน BL ที่ Confirm / ขอยกเลิก และปลายทางที่ยังรอรับทราบ (ส่งไม่ถึงปลายทาง = แจ้งแยกอีกข้อความ)
5. **ปลายทางกดรับทราบ** → ระบบปลายทางปรับตามทุกรอบที่ค้าง เรียงตามเวลาที่ KOLA ส่ง
   - **SHIPME** (เมนูแพลนงาน · ผู้จัดการ / admin · แถบ "📨 แพลนจาก ERP KOLA รอรับทราบ"): ย้ายวัน = `planReschedule` (ค่าใช้จ่ายตามไป) · เพิ่ม/แก้ = ตรรกะเดียวกับ "📥 รับ Transport Request" · ลด = ลบแถวที่ KOLA ส่งมา
     แถวที่กรอกค่าใช้จ่าย / หมายเหตุ / วันส่งเอกสารแล้ว **ทีม SHIPME ติ๊กยืนยันเองจึงลบ** (ไม่ติ๊ก = คงแถวไว้ และรายงานกลับ) · แก้เลข BL = เปลี่ยนเลข BL ทุกที่ (`renameBl`)
   - **TTN** (หน้า Sale KOLA · บทบาท sale_kola / admin · แถบ "แพลนจาก ERP KOLA รอรับทราบ"): เพิ่ม/แก้/ย้ายวัน = กติกาเดียวกับ `kola_receive_plan` · ลด BL หรือตู้ที่เอาออกจาก BL = ยกเลิกงาน (งานที่ส่งบัญชีแล้วไม่ยกเลิก) · งานที่รอบของ KOLA เคยยกเลิกแล้ว KOLA ส่งกลับมา = เปิดงานกลับ
     งานที่ TTN จากเมนูนี้ยังเป็น**งานทดสอบ** (`source_ref` `KTEST-…` · ป้าย "ทดสอบ") เหมือนเมนู ทดสอบส่งแพลน → ERP TTN — รอบของงานทดสอบไม่แตะงานจากการสั่งลากจริง
6. **KOLA ถามสถานะกลับ** (`refreshAcks`: `kolaRoundStatus` / `kola_round_status`) — ประวัติรอบการส่งแสดง `SHIPME รับทราบแล้ว 7/12 14:05` · ใครรับทราบ · สรุปสิ่งที่ปลายทางปรับ · แถวในตารางที่ปลายทางยังไม่รับทราบติด `⏳ รอรับทราบ: SHIPME · TTN`
   - ปลายทาง**สะกิด KOLA** หลังรับทราบ: `POST https://erp-kola.vercel.app/api/tr/poke` (ไม่มีข้อมูล ไม่ต้องยืนยันตัว · ตอบ 204 · KOLA เว้นระยะ 3 วินาที) → KOLA ถามสถานะทันที แจ้ง Web push "รับทราบแล้ว" และลบ BL ที่ทั้งสองระบบยืนยันยกเลิกครบ — ไม่สะกิดก็ได้ผลเดียวกันตอนมีคนเปิดหน้ากลาง / เมนู

โค้ด: `src/lib/transport-request/rounds.ts` (รายการของรอบ — ฟังก์ชันล้วน) · `round-send.ts` (บันทึก → ส่ง → Web push ถ้าส่งไม่ถึง) · `round-store.ts` (ส่ง / ถามสถานะ) · `hub-sync.ts` (ตามรอบ: ส่งที่ค้าง · ถามรับทราบ · ลบ BL ที่ยกเลิกครบ) · `sent-store.ts` (`recordChanges`) · ทดสอบ `tests/transport-rounds.ts`
ฝั่งปลายทาง: SHIPME `src/lib/kola-rounds.ts` + `public/kola-rounds.js` + migration `0033_kola_plan_rounds` · TTN `supabase/migrations/2026120715_kola_rounds.sql` + `public/js/pages/sale-jobs.js`
รับทราบจากหน้ากลาง KOLA (13 ธ.ค. 69): SHIPME action `kolaRoundAckFromKola` (ไม่มี migration) · TTN `supabase/migrations/2026121301_kola_round_ack_by_key.sql` (`kola_round_ack_apply` · `kola_round_ack_by_key`) —
ขึ้นระบบ TTN (`npm run db:apply supabase/migrations/2026121301_kola_round_ack_by_key.sql`) และ deploy SHIPME **ก่อน** deploy KOLA (KOLA ขึ้นก่อน = กดแล้วได้ข้อความ "ยังไม่มีช่องรับทราบ" ไม่มีอะไรเสีย)

**ลำดับการขึ้นระบบ:** SHIPME (`npm run db:migrate` + deploy) และ TTN (`npm run db:apply supabase/migrations/2026120715_kola_rounds.sql` + deploy) **ก่อน** → KOLA `npm run migrate:transport-rounds` → deploy KOLA
KOLA ขึ้นก่อนปลายทาง = รอบขึ้น "ส่งไม่ถึง" ค้างไว้ (ไม่หาย) พอปลายทางขึ้นแล้วเปิดหน้าเมนูอีกครั้งระบบส่งให้เอง

## สถานะส่งแล้ว + แก้ไขหลังส่ง

สเปก: `docs/superpowers/specs/2026-12-02-transport-request-sent-status-and-edits-design.md` (root ของ repo)

- **KOLA เก็บสำเนาที่ส่งไปล่าสุดต่อ BL** ใน `shipme_transport_sent` และประวัติใน `shipme_transport_changes`
  - migration: `npm run migrate:transport-sent` แล้ว `npm run migrate:transport-rounds` แล้ว `npm run migrate:plan-hub`
  - ของที่ส่งไปก่อนมีตาราง: `SHIPME_DATABASE_URL=… npm run backfill:transport-sent`
- **แท็บสถานะของตาราง** (ผู้ใช้กำหนด 13 ธ.ค. 69 · `hub.menuTab`): `ทั้งหมด` · `ยังไม่ส่งตารางกลาง` (BL ใหม่ + ชีตเปลี่ยน / ย้ายวัน / กลับมาอยู่ในชีต / ติ๊กลดออกที่ยังไม่ส่ง) · `Waiting` (รอ Head Officer กด Confirm — รวมแก้ไขรอคอนเฟิร์ม) · `Complete` (Confirmed ไม่มีอะไรค้าง) · `Request Cancellation` (ขึ้นเฉพาะเมื่อมี)
  - **เน้นเตือนชุดที่ยังไม่ Complete:** แท็บที่ยังมีค้างขึ้น ⚠️ สีส้ม · แถบเตือน "ยังไม่ Complete N BL" แยกตามสาเหตุ · แถวยังไม่ส่ง = ส้ม · Waiting / Confirmed แต่ไม่อยู่ในชีต = เหลือง · ขอยกเลิก = แดง (`menuWarn`)
  - ปุ่ม "ส่งเข้าหน้าแพลนกลาง" ยังส่ง**ทุกแถวที่ต้องส่ง** ไม่ใช่เฉพาะแท็บที่เปิด
- **คอลัมน์ "สถานะ" ของเมนู:** ยังไม่เข้าหน้ากลาง / Waiting / Confirmed (+ `มีแก้ไขรอคอนเฟิร์ม` · เวลา · ผู้ส่ง · ปลายทางที่ยังรอรับทราบ) / Request Cancellation (รอปลายทางยืนยันยกเลิก — ส่งไม่ได้) / ไม่อยู่ในชีตแล้ว · ชีตต่างจากหน้ากลาง = `ชีตเปลี่ยน: เดิม → ใหม่` / `ชีตย้ายวัน`
  - ตัวตนของงาน = BL ถ้า BL เดิมมีวันที่ต่าง = ย้ายวัน
- **ส่งการแก้ไข:** กด "ส่งเข้าหน้าแพลนกลาง" — ทุกอย่างที่ต่างจากหน้ากลางเข้าไปพร้อมกัน (แถวที่เหมือนเดิม / ผิดพลาดไม่ส่ง) · BL ที่ยัง Waiting แก้ทันที · BL ที่ Confirmed แล้วเป็น "แก้ไขรอคอนเฟิร์ม" · ตอน Confirm ปลายทางทำตามลำดับ ย้ายวัน → เพิ่ม/แก้ ต่อ BL
  - ย้ายวันที่ SHIPME ไม่สำเร็จด้วยเหตุอื่นที่ไม่ใช่ "ไม่พบแถววันเดิม" = ไม่บันทึกแถวนั้นที่วันใหม่ (กัน BL ซ้ำ 2 วัน) และรายงานกลับในสรุปของรอบ
- **แถว "ไม่อยู่ในชีตวันนี้":** BL ที่ส่งไปแล้วของวันนั้นแต่หายจากชีต ขึ้นเฉพาะแท็บที่อ่านได้
  - ถ้าชีตเลื่อนไปวันอื่น = ใส่เป็น "ย้ายวัน" ให้เองตอนดึงชีต
  - นอกนั้น = **ติ๊ก "ลดออกจากแพลน" ให้เอง** (เอาติ๊กออกได้ก่อนส่ง ถ้ายังต้องลาก) — BL ที่ยัง Waiting ถูกลบออกจากหน้ากลางเลย · BL ที่ Confirmed แล้วติดป้าย "ไม่อยู่ในชีตแล้ว" ให้ไปกด Request Cancellation ที่หน้ากลาง (ส่งแถวนั้นอีกครั้ง = เอาป้ายออก)
- **แจ้งเตือน:** Web push ของหน้ากลาง (ดู "หน้ากลางแพลนลากตู้") — **เลิกแจ้งกลุ่ม LINE ตั้งแต่ 8 ธ.ค. 69** (OA "ใช้แจ้งตารางขนส่ง" ใน `/master/monitor` ถูกถอด · คอลัมน์ `line_ok` ไม่ถูกเขียนแล้ว)
- **หน้ากลาง `/tr/plan/<key>`:** แทน "แพลนรวมรายวัน" เดิม — ดูหัวข้อ "หน้ากลางแพลนลากตู้"
- **ตารางคัดลอกลงชีต `/tr/<batchId>`:** 1 หน้าต่อรอบการส่ง 1 รอบ (ลิงก์อยู่ในประวัติรอบการส่งของเมนู) — แบบ 6 คอลัมน์เดิม · หน้ากลางมีปุ่ม "คัดลอก (ต่อท้ายชีต)" แบบ 6 คอลัมน์เดียวกันต่อวัน + ปุ่มคัดลอกแบบ 16 คอลัมน์
  - เปิดได้โดยไม่ต้องล็อกอิน — batchId สุ่ม 80 bit · อ่านอย่างเดียว · หมดอายุ 30 วัน · noindex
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
| KOLA | `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | `npx web-push generate-vapid-keys` (ครั้งเดียว — เปลี่ยนคีย์ = ทุกคนต้องกดเปิดการแจ้งเตือนใหม่) |
| KOLA | `VAPID_SUBJECT` | `mailto:<อีเมลผู้ดูแล>` |
| SHIPME | `KOLA_POKE_URL` | `https://erp-kola.vercel.app/api/tr/poke` (ไม่ตั้ง = ไม่สะกิด KOLA เห็นการรับทราบตอนมีคนเปิดหน้ากลาง) |
| TTN | `KOLA_POKE_URL` | ค่าเดียวกัน |

- ตั้งไม่ครบ = เมนูของ KOLA ขึ้นว่า "ยังไม่ได้ตั้งค่าการเชื่อม SHIPME" และไม่ส่งอะไรออกไป
- ระบบทดสอบ erp-kola-test ไม่ต้องตั้ง
- ไม่ตั้ง `VAPID_*` ครบสามค่า = หน้ากลางไม่แสดงปุ่มเปิดการแจ้งเตือน และไม่ส่ง Web push (Confirm / ขอยกเลิกยังทำงานปกติ)
- migration ของหน้ากลาง: `npm run migrate:plan-hub` (เพิ่มคอลัมน์ `status` / `pending` / `missing` / `cancel_reason` / `cancel_batch_id` ในสำเนา + ตาราง `plan_push_subscriptions` / `plan_hub_state` · แถวเดิม = `confirmed`) — **ต้องรันก่อน deploy**

## ถอดออกเมื่อ KOLA ส่งเองได้

ฝั่ง KOLA ลบสิ่งเหล่านี้:
- หน้า `src/app/(app)/nam/transport-request` และ `src/app/(app)/nam/transport-docs` (+ หน้า redirect เดิมใต้ `src/app/(app)/may/`)
- คอมโพเนนต์ `TransportRequestImport` / `TransportDocsUpload`
- `src/lib/actions/transport-request.ts` และ `src/lib/transport-request/ai-read.ts`
- เมนู 2 รายการใน `layout.tsx`
- `src/lib/transport-request/sent.ts` / `sent-store.ts` / `rounds.ts` / `round-send.ts` / `round-store.ts` / `sync.ts` · `src/lib/ttn-plan-rows.ts`
- ตาราง `shipme_transport_sent` / `shipme_transport_changes` / `transport_rounds`
- สคริปต์ `migrate-transport-sent.ts` / `migrate-transport-rounds.ts` / `backfill-transport-sent.ts`
- setting `lineSetting / transportAccount` (เลิกใช้แล้วตั้งแต่ 8 ธ.ค. 69 — ค่าที่เก็บไว้ไม่ถูกอ่าน)
- หน้ากลาง: `src/app/tr/plan` · `src/app/api/tr` · `src/components/PlanHub.tsx` / `PlanPushButton.tsx` · `src/lib/actions/plan-hub.ts` · `src/lib/transport-request/hub*.ts` · `src/lib/push/` · `public/plan-sw.js` · ตาราง `plan_push_subscriptions` / `plan_hub_state` · สคริปต์ `migrate-plan-hub.ts` · ตัวแปร `VAPID_*`

เก็บไว้ใช้ต่อ:
- `doc-status` และ `shipme-client.ts`
- action `kola*` ฝั่ง SHIPME

## แก้งาน KOLA หลังส่งแล้ว — ขึ้นเป็น "แก้ไขรอคอนเฟิร์ม" ที่หน้ากลาง (KOLA เป็นหลัก · 4 ธ.ค. 69 · ผ่านหน้ากลางตั้งแต่ 8 ธ.ค. 69)

งานที่อยู่ในหน้ากลาง (`shipme_transport_sent`) แล้ว ถ้าแก้ **เลข BL / เลขตู้** ในงาน KOLA ระบบ**ไม่ส่งปลายทางเอง** (`src/lib/transport-request/sync.ts` → `planJobDrift` → `applyIntake`): BL ที่ยัง Waiting = แก้ค่าในหน้ากลางทันที · BL ที่ Confirmed แล้ว = เก็บเป็น "แก้ไขรอคอนเฟิร์ม" (`pending`) — ไปถึง SHIPME + TTN เมื่อ Head Officer กด Confirm ที่หน้ากลาง · BL ที่ขอยกเลิกอยู่ = ไม่แตะ

- จุดที่ผูก: แก้ข้อมูล BL (`updateBlInfo`) · ส่ง DO ให้ Partner / บันทึก (`saveDoHandoff`) · ADMIN แก้งาน (`adminUpdateJob`) — ทำหลังตอบหน้าเว็บ (`after`)
- กันตกหล่น: เปิดหน้า Transport Request ของวันลากใด ตรวจ BL ที่ส่งไปของวันนั้นกับงาน KOLA ก่อนแสดงทุกครั้ง
- BL เปลี่ยน → รายการ "แก้" ที่บอกเลข BL เดิม (`prevBl`) — ตอนรับทราบ SHIPME เปลี่ยนเลข BL ทุกที่ (ตารางขนส่ง · แพลนงาน · ไฟล์ใบขน/E-Office · การ์ดงานปล่อย ค่าใช้จ่ายคงเดิม) แล้วบันทึกแถวล่าสุด · TTN ใช้งานเดิมของตู้นั้น (ไม่เปิดงานซ้ำ)
- หลัง Confirm: สำเนาย้ายไป BL ใหม่ · ประวัติเดิมเปลี่ยนเป็น BL ใหม่ (ลิงก์ตารางคัดลอก /tr/<batch> เก่าขึ้นเลขที่ถูก) · ระหว่างรอ หน้ากลางแสดงค่าใหม่ + ไฮไลต์ช่องที่เปลี่ยน + `✏️ แก้ไขรอคอนเฟิร์ม: เลข BL เดิม → ใหม่` · แจ้ง Web push
- ช่องอื่น (วันลาก · ท่า · ชิปเปอร์ · ETA) ยังมาจากชีต Transport Request ตามเดิม
