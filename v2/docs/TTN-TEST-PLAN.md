# ทดสอบส่งแพลน → ERP TTN (เมนูชั่วคราวของ Head Officer)

**สถานะ:** ใช้ช่วงทดสอบ ERP TTN — ให้ฝั่ง Sale ของ TTN มีข้อมูลงานจาก KOLA ไว้ลองทำงาน โดยไม่ต้องสั่งลากจริง
**หน้า:** `/nam/ttn-test` · เมนู Head Officer → "ทดสอบส่งแพลน → ERP TTN (ชั่วคราว)" · สิทธิ์ NAMKANG (และ ADMIN)

## ทำอะไร

ติ๊กงาน → เลือกวันลาก → **ส่งทดสอบ** = ส่งทุกตู้ของงานที่เลือกเข้า ERP TTN ผ่านช่องรับเดียวกับการสั่งลากจริง
(`kola_receive_plan` · ค่า `TTN_SUPABASE_URL` / `TTN_SUPABASE_ANON_KEY` / `TTN_INBOUND_KEY` ชุดเดิม) ข้อมูลประกอบเหมือนของจริงทุกช่อง

รายการในหน้า = งานที่มีรายการตู้ทุกงาน (ไม่ต้องรอส่ง Partner) ยกเว้นงาน MUO

## ไม่รบกวนระบบหลัก

| | สั่งลากจริง (`/nam/haul`) | ทดสอบ (`/nam/ttn-test`) |
|---|---|---|
| `haul_plans` | บันทึกวันลาก · `ttn_sent_at` / `ttn_error` | **ไม่อ่าน ไม่เขียน** |
| ไทม์ไลน์งาน / activity log | ลง `HAUL_PLAN_SENT` | ไม่ลง |
| MAY · LINE · SHIPME | ตามปกติ | ไม่แจ้ง ไม่ส่ง |
| ตัวตนของงานที่ TTN (`source_ref`) | id ตู้ | `KTEST-<id ตู้>` + `test: true` |

- ฝั่ง KOLA ไม่มีอะไรถูกบันทึก คอลัมน์สถานะในตารางจึงเป็นของการสั่งลากจริง ไม่เปลี่ยนเมื่อส่งทดสอบ
- เพราะ `source_ref` คนละตัว สั่งลากจริงภายหลังจะได้งานใหม่ที่ TTN — ไม่ทับงานทดสอบ และไม่รับคนขับ/ราคาที่ลองใส่ไว้ในงานทดสอบ
- ส่งงานเดิมซ้ำ = อัปเดตงานทดสอบเดิม (เปลี่ยนวันลากได้ ถ้า TTN ยังไม่ยืนยันแพลนวันนั้น)
- ฝั่ง TTN: งานเข้าหน้า **Sale KOLA** ติดป้าย **ทดสอบ** · งานทดสอบค้างอยู่ที่ TTN จนกว่าจะลบที่ฝั่ง TTN

## โค้ด

- `src/lib/ttn-test-row.ts` — ทำเครื่องหมายแถวทดสอบ (ทดสอบ: `npx tsx scripts/test-ttn-test.ts`)
- `src/lib/ttn.ts` — `pushTtnTest()` · `ttnRows(ids, testDate)` · ส่วนเรียก TTN ใช้ร่วมกับ `pushToTtn()` (`sendRows`)
- `src/lib/actions/ttn-test.ts` — action `sendTtnTest`
- `src/app/(app)/nam/ttn-test/page.tsx` — หน้า · เมนูใน `src/app/(app)/layout.tsx`

## ถอดออกเมื่อเลิกทดสอบ

ลบหน้า `nam/ttn-test` · `actions/ttn-test.ts` · `ttn-test-row.ts` · `scripts/test-ttn-test.ts` · เมนูใน `layout.tsx` · `pushTtnTest` และพารามิเตอร์ `testDate` ใน `ttn.ts` · เอกสารนี้
