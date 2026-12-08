# ทดสอบส่งแพลน → ERP TTN (เมนูชั่วคราวของ Head Officer)

**สถานะ:** ใช้ช่วงทดสอบ ERP TTN — ให้ฝั่ง Sale ของ TTN มีข้อมูลงานจาก KOLA ไว้ลองทำงาน โดยไม่ต้องสั่งลากจริง
**หน้า:** `/nam/ttn-test` · เมนู Head Officer → "ทดสอบส่งแพลน → ERP TTN (ชั่วคราว)" · สิทธิ์ NAMKANG (และ ADMIN)

## ทำอะไร

ขั้นตอนเดียวกับเมนู **ส่ง Transport Request → SHIPME** (ปุ่มส่ง SHIPME) แต่ปลายทางคือ ERP TTN:

1. อ่านชีต Transport Request ไฟล์เดียวกัน ([ชีต](https://docs.google.com/spreadsheets/d/1LyC8o1eYEawjr7IvHkd7Eqd3cAIs90CsZrtB_b7pzpY) · แท็บ MAESOT FREEZONE เฉพาะ NOTIFY = KOLA + แท็บ TRANSIT · ค่า env `TRANSPORT_REQUEST_SHEET_*` ชุดเดิม)
2. เลือกวัน: วันนี้ / พรุ่งนี้ / อีก 2 วัน หรือเลือกวันที่ = กรองตามคอลัมน์ **TRANSPORT** (วันลากตู้)
3. จับคู่งาน KOLA ด้วยเลข BL (ตัวจับคู่เดียวกับเมนู SHIPME) — แสดงเลขงาน คำเตือน และที่มาของข้อมูลที่จะส่ง
4. ติ๊กแถว → **ส่งทดสอบ → ERP TTN** ผ่านช่องรับเดียวกับการสั่งลากจริง (`kola_receive_plan` · `TTN_SUPABASE_URL` / `TTN_SUPABASE_ANON_KEY` / `TTN_INBOUND_KEY` ชุดเดิม)

ข้อมูลที่ส่ง (ตู้ละแถว · วันลาก = TRANSPORT ในชีต):

| แถวในชีต | ข้อมูลที่ส่ง | `source_ref` |
|---|---|---|
| จับคู่งาน KOLA ได้ และงานมีรายการตู้ | ทุกตู้ของงาน ข้อมูลประกอบจากงาน KOLA เหมือนการสั่งลากจริงทุกช่อง | `KTEST-<id ตู้>` |
| ไม่พบใน KOLA หรืองานยังไม่มีรายการตู้ | ตู้ตามที่ชีตระบุ ข้อมูลจากชีต (ชิปเปอร์ · BL · สายเรือ · เรือ · ท่า · ETA) | `KTEST-SHEET-<BL>-<เลขตู้>` |
| ไม่มีเลขตู้ทั้งใน KOLA และชีต | ข้าม (TTN รับตู้ละแถว) | – |

ทุกแถว (ทั้งสองแบบ) ส่งค่าจากคอลัมน์ในชีตเพิ่ม 2 ช่อง:

| คอลัมน์ในชีต | ช่องที่ส่ง | ช่องที่ ERP TTN |
|---|---|---|
| CUSTOMER | `pic` | Person in Charge (PIC) |
| WEIGHT (น้ำหนักรวมของ BL) | `weight_doc_kg` ใส่ซ้ำทุกตู้ของ BL | Cargo Weight (KG) — ใช้น้ำหนักรวมไปก่อนที่หน้า Sale น้ำหนักรายตู้แก้ที่ฝั่ง Fleet |

ชีตไม่มีน้ำหนัก: แถวจากงาน KOLA ใช้น้ำหนักของตู้ใน KOLA (ถ้ามี) · การสั่งลากจริง (`/nam/haul`) ยังไม่ส่ง `pic` และยังส่งน้ำหนักของตู้ตามเดิม
ฝั่ง TTN ใส่ Service Type = Import Cons · Customer Name = KOLA SHIPPING ให้งานจาก KOLA เองทุกงาน · Description / Origin = ชนิดสินค้า / PORT OF DISCHARGE ที่รอบของหน้ากลางส่งมา (ไม่ส่งมา = Used car / LCH ตามเดิม)

## สองทางที่งานทดสอบไป ERP TTN (ตั้งแต่ 7 ธ.ค. 69)

| | เมนูนี้ `/nam/ttn-test` | เมนู ส่ง Transport Request `/nam/transport-request` → หน้ากลาง `/tr/plan/<key>` |
|---|---|---|
| ใช้เมื่อ | ลองส่ง / ส่งซ้ำเฉพาะแถวที่ติ๊ก | แพลนประจำวัน — เมนูส่งเข้าหน้ากลางเป็น Waiting แล้ว Head Officer กด **Confirm** ที่หน้ากลาง ไปทั้ง SHIPME และ TTN |
| มีผลที่ TTN | **ทันที** (`kola_receive_plan`) | เมื่อ **Confirm ที่หน้ากลาง** แล้ว Sale KOLA กด **รับทราบ** (`kola_receive_round` → `kola_round_ack`) — Waiting ยังไม่ไป TTN |
| เพิ่ม / ลดแพลนภายหลัง | ไม่ตาม — เมนูนี้ไม่จำว่าเคยส่งอะไร ลดงานต้องยกเลิกที่ TTN เอง | แก้ = "แก้ไขรอคอนเฟิร์ม" ที่หน้ากลาง กด Confirm จึงไป · ลด = Request Cancellation → ยกเลิกงานที่ TTN เมื่อรับทราบ · TTN สะกิด KOLA หลังรับทราบ (`KOLA_POKE_URL`) |
| KOLA บันทึก | ไม่บันทึก | สถานะของ BL ที่หน้ากลาง + รอบการส่ง (`transport_rounds`) + สถานะรับทราบ |
| แจ้งเตือน | ไม่แจ้ง | Web push ของหน้ากลาง (เลิกแจ้งกลุ่ม LINE ตั้งแต่ 8 ธ.ค. 69) |
| ข้อมูลที่ TTN ได้เพิ่ม | – | ชนิดสินค้า (`product`) · PORT OF DISCHARGE (`pod`) · ปลายทาง (`destination`) — ไม่ได้สถานะ DO / E-OFFICE |

ทั้งสองทางสร้างแถวด้วยตัวเดียวกัน (`src/lib/ttn-plan-rows.ts`) จึงได้ `source_ref` `KTEST-…` ตัวเดียวกัน — ส่งจากทางไหนก็เป็นงานทดสอบงานเดิมที่ TTN ไม่เกิดงานซ้ำ
รายละเอียด: [`SHIPME-TRANSPORT-REQUEST.md`](SHIPME-TRANSPORT-REQUEST.md) หัวข้อ "หน้ากลางแพลนลากตู้" และ "รอบการส่ง + ปลายทางรับทราบ"

## ไม่รบกวนระบบหลัก

| | สั่งลากจริง (`/nam/haul`) | ทดสอบ (`/nam/ttn-test`) |
|---|---|---|
| `haul_plans` | บันทึกวันลาก · `ttn_sent_at` / `ttn_error` | **ไม่อ่าน ไม่เขียน** |
| ไทม์ไลน์งาน / activity log | ลง `HAUL_PLAN_SENT` | ไม่ลง |
| MAY · LINE · SHIPME | ตามปกติ | ไม่แจ้ง ไม่ส่ง |
| `shipme_transport_sent` / การส่งตามให้ SHIPME (`syncSentJobs`) | เมนู SHIPME ทำ | **ไม่อ่าน ไม่เขียน ไม่เรียก** |
| ตัวตนของงานที่ TTN (`source_ref`) | id ตู้ | `KTEST-…` + `test: true` |

- ฝั่ง KOLA ไม่มีอะไรถูกบันทึก (อ่านชีตและงาน KOLA อย่างเดียว) หน้าเมนูจึงไม่จำว่าแถวไหนเคยส่งทดสอบแล้ว
- เพราะ `source_ref` คนละตัว สั่งลากจริงภายหลังจะได้งานใหม่ที่ TTN — ไม่ทับงานทดสอบ และไม่รับคนขับ/ราคาที่ลองใส่ไว้ในงานทดสอบ
- ส่งงานเดิมซ้ำ = อัปเดตงานทดสอบเดิม (เปลี่ยนวันลากได้ ถ้า TTN ยังไม่ยืนยันแพลนวันนั้น)
- ฝั่ง TTN: งานเข้าหน้า **Sale KOLA** ติดป้าย **ทดสอบ** · งานทดสอบค้างอยู่ที่ TTN จนกว่าจะลบที่ฝั่ง TTN

## โค้ด

- `src/lib/ttn-test-row.ts` — ทำเครื่องหมายแถวทดสอบ + สร้างแถวจากข้อมูลชีต (ทดสอบ: `npx tsx scripts/test-ttn-test.ts`)
- `src/lib/ttn-plan-rows.ts` — แถวชีต (จับคู่งาน KOLA แล้ว) → แถวที่ส่ง TTN ตู้ละแถว · ใช้ร่วมกับรอบการส่งของเมนู ส่ง Transport Request
- `src/lib/ttn.ts` — `sendTtnTestRows()` · `ttnRows(ids, testDate)` · ส่วนเรียก TTN ใช้ร่วมกับ `pushToTtn()` (`sendRows` · `ttnRpc`) · `sendTtnRound()` / `ttnRoundStatus()` ของรอบการส่ง
- `src/lib/transport-request/sheet.ts` — อ่านชีต Transport Request (ย้ายมาจาก `actions/transport-request.ts` ใช้ร่วมกับเมนู SHIPME)
- `src/lib/actions/ttn-test.ts` — action `loadTtnTestSheet` / `sendTtnTestSheet`
- `src/components/TtnTestImport.tsx` · `src/app/(app)/nam/ttn-test/page.tsx` — หน้า · เมนูใน `src/app/(app)/layout.tsx`

## ถอดออกเมื่อเลิกทดสอบ

ลบหน้า `nam/ttn-test` · `components/TtnTestImport.tsx` · `actions/ttn-test.ts` · `ttn-test-row.ts` · `scripts/test-ttn-test.ts` · เมนูใน `layout.tsx` · `sendTtnTestRows` และพารามิเตอร์ `testDate` ใน `ttn.ts` · เอกสารนี้
(`transport-request/sheet.ts` · `ttn-plan-rows.ts` · `ttnTestRow` เก็บไว้ — รอบการส่งของเมนู ส่ง Transport Request ใช้อยู่ · เมื่อเลิกส่งเป็นงานทดสอบให้เปลี่ยนที่ `round-send.ts` `buildTtnOps`)
