/**
 * คำขอเพิ่มชื่อใหม่ (Shipper / Consignee / Notify Party) ที่รอ Senior หรือ Head Officer อนุมัติ
 *
 * ชื่อที่ขอเพิ่มเป็นแถวใน master_records ตั้งแต่ตอนขอ งานจึงอ้าง id เดิมได้ตลอด อนุมัติแล้วไม่ต้องย้ายอะไร
 * ระหว่างรอแถวยังปิดใช้ (is_active = false) และช่อง value เก็บสถานะคำขอไว้ — value ของหัวข้อพวกนี้ไม่มีใครใช้
 */
export const NAME_REQUEST_LABELS: Record<string, string> = {
  shippers: 'Shipper', consignees: 'Consignee', notify: 'Notify Party',
};

/** Senior Officer = FAH · Head Officer = NAMKANG */
export const NAME_REQUEST_APPROVERS = ['FAH', 'NAMKANG'];

export type NameRequest = {
  nameRequest: 'PENDING' | 'REJECTED';
  by: string; byName: string; at: string;
  reason?: string; decidedBy?: string;
};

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
