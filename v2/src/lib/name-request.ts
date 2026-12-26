/**
 * คำขอเพิ่มชื่อใหม่ (Shipper / Consignee / Notify Party / Client in charge) ที่รอ Senior หรือ Head Officer อนุมัติ
 *
 * ระหว่างรอ บันทึกงานด้วยชื่อนั้นไม่ได้ (assertNamesUsable) คำขอจึงพกเอกสารและข้อมูลใบงานไปให้ผู้อนุมัติดูเอง
 * ชื่อที่ขอเพิ่มเป็นแถวใน master_records ตั้งแต่ตอนขอ ฟอร์มที่เปิดค้างอยู่จึงใช้ id เดิมบันทึกต่อได้ทันทีที่อนุมัติ
 * ระหว่างรอแถวยังปิดใช้ (is_active = false) และช่อง value เก็บสถานะคำขอไว้ — value ของหัวข้อพวกนี้ไม่มีใครใช้
 */
export const NAME_REQUEST_LABELS: Record<string, string> = {
  shippers: 'Shipper', consignees: 'Consignee', notify: 'Notify Party', people: 'Client in charge',
};

/** Senior Officer = FAH · Head Officer = NAMKANG */
export const NAME_REQUEST_APPROVERS = ['FAH', 'NAMKANG'];

export type NameRequest = {
  nameRequest: 'PENDING' | 'REJECTED';
  by: string; byName: string; at: string;
  reason?: string; decidedBy?: string;
  /** Client in charge ของใบงานที่ขอชื่อนี้ — ประกอบการพิจารณา */
  personId?: string;
  /** ข้อมูลที่กรอกในใบงานตอนขอ เป็นคู่ป้าย-ค่า */
  details?: Array<[string, string]>;
  /** ขอจากงานที่มีอยู่แล้ว — เอกสารดูจากไฟล์ของงาน */
  jobId?: string;
  /** ขอจากใบที่ยังไม่บันทึก — ไฟล์ที่แนบมากับคำขอ ลบทิ้งเมื่อตัดสินแล้ว */
  doc?: { key: string; name: string; type: string };
};

/** ผลของคำขอ ณ ตอนนี้ — ฟอร์มที่เปิดค้างรอใช้ปลดล็อกปุ่มบันทึก */
export type NameState = { id: string; state: 'APPROVED' | NameRequest['nameRequest']; code: string | null; name: string; reason: string };

/** อ่านข้อมูลใบงานที่ฟอร์มส่งมากับคำขอ — ตัดให้สั้น ข้ามค่าว่าง */
export function readDetails(raw: string): Array<[string, string]> {
  try {
    const list: unknown = JSON.parse(raw || '[]');
    return (Array.isArray(list) ? list : [])
      .filter((r): r is [unknown, unknown] => Array.isArray(r) && r.length === 2)
      .map(([k, v]): [string, string] => [String(k).slice(0, 40), String(v ?? '').trim().slice(0, 200)])
      .filter(([k, v]) => k && v)
      .slice(0, 10);
  } catch {
    return [];
  }
}

/** ขึ้นต้นของ value ใช้ค้นในฐานข้อมูล — nameRequest ต้องเป็นคีย์แรกเสมอ */
export const REQUEST_PREFIX = '{"nameRequest":"';
export const PENDING_PREFIX = `${REQUEST_PREFIX}PENDING"`;

export const writeNameRequest = ({ nameRequest, ...rest }: NameRequest) => JSON.stringify({ nameRequest, ...rest });

/** สถานะคำขอของแถวหนึ่ง — null เมื่อใช้งานได้แล้ว หรือถูกปิดใช้ด้วยเหตุอื่น */
export function readNameRequest(row: { isActive: boolean; value: string | null }): NameRequest | null {
  if (row.isActive || !row.value?.startsWith(REQUEST_PREFIX)) return null;
  try {
    return JSON.parse(row.value) as NameRequest;
  } catch {
    return null;
  }
}

export type JobNameRequest = { label: string; name: string; state: NameRequest['nameRequest']; reason: string };

/** บอกว่าติดชื่อไหน และต้องทำอะไรต่อ */
export const nameRequestMessage = (r: JobNameRequest) => (r.state === 'PENDING'
  ? `${r.label} "${r.name}" ยังรอ Senior หรือ Head Officer อนุมัติ`
  : `${r.label} "${r.name}" ไม่ผ่านการอนุมัติ${r.reason ? ` (${r.reason})` : ''} — กด "แก้ไข" แล้วเลือกชื่ออื่น`);
