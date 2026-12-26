/**
 * รายงานอนุมัติ / แก้ไข (เมนู SYSTEM) — ส่วนที่คำนวณล้วน ไม่แตะฐานข้อมูล
 *
 * อ่านจาก activity_log ซึ่งบันทึกทุกครั้งที่มีคนขอ อนุมัติ หรือแก้ จึงย้อนดูของก่อนมีรายงานนี้ได้ด้วย
 * แถวเก่าไม่มีรายละเอียดว่าแก้อะไร (changes / asked) — รายงานบอกตรง ๆ ว่าไม่ได้เก็บไว้
 */

/** ป้าย · ก่อนแก้ · หลังแก้ */
export type Change = [label: string, before: string, after: string];

export type JobSnapshot = {
  fields: Array<[label: string, value: string]>;
  /** รายการย่อย (ตู้ / BL รายใบ) เทียบด้วย id */
  rows: Array<{ id: string; label: string; value: string }>;
};

export function diffSnapshots(before: JobSnapshot, after: JobSnapshot): Change[] {
  const was = new Map(before.fields);
  const fields = after.fields
    .map(([label, value]): Change => [label, (was.get(label) ?? '').trim(), value.trim()])
    .filter(([, a, b]) => a !== b);
  const old = new Map(before.rows.map((r) => [r.id, r]));
  const kept = new Set(after.rows.map((r) => r.id));
  return [
    ...fields,
    ...after.rows.filter((r) => old.get(r.id)?.value !== r.value).map((r): Change => [r.label, old.get(r.id)?.value ?? '', r.value]),
    ...before.rows.filter((r) => !kept.has(r.id)).map((r): Change => [r.label, r.value, '']),
  ];
}

export type LogRow = { action: string; entityType: string | null; entityId: string | null; detail: string | null; at: string; who: string };

/** detail บางแถวถูกเขียนก่อนมีรูปแบบนี้ — อ่านไม่ได้ถือว่าไม่มีรายละเอียด */
export function readDetail(raw: string | null): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** null = แถวรุ่นเก่าที่ไม่ได้เก็บรายละเอียด */
export function readChanges(raw: string | null): Change[] | null {
  const list = readDetail(raw).changes;
  if (!Array.isArray(list)) return null;
  return list.filter((c): c is Change => Array.isArray(c) && c.length === 3).map(([a, b, c]) => [String(a), String(b), String(c)]);
}

/** PENDING รอ · APPROVED / REJECTED ตัดสินแล้ว · DIRECT ผู้มีสิทธิ์เพิ่มเอง ไม่ต้องขอ · EDITED แก้ชื่อที่มีอยู่ก่อนแล้ว */
export type NameResult = 'PENDING' | 'APPROVED' | 'REJECTED' | 'DIRECT' | 'EDITED';
export type NameHistory = {
  key: string; id: string; type: string;
  /** ชื่อที่ขอมา · ชื่อล่าสุดหลังแก้ */
  asked: string; name: string;
  createdBy: string; createdAt: string;
  result: NameResult; decidedBy: string; decidedAt: string; reason: string;
  edits: Array<{ by: string; at: string; before: string; after: string }>;
};

/**
 * จับคู่คำขอกับผลตัดสินของชื่อแต่ละตัว — logs ต้องเรียงจากเก่าไปใหม่
 * ขอซ้ำหลังไม่ผ่านใช้ id เดิม จึงขึ้นเป็นคนละแถว
 */
export function nameHistory(logs: LogRow[]): NameHistory[] {
  const out: NameHistory[] = [];
  const last = new Map<string, NameHistory>();
  const open = (l: LogRow, name: string, result: NameResult, createdBy = l.who, createdAt = l.at) => {
    const row: NameHistory = {
      key: `${l.entityId}/${out.length}`, id: l.entityId ?? '', type: l.entityType ?? '', asked: name, name,
      createdBy, createdAt, result, decidedBy: '', decidedAt: '', reason: '', edits: [],
    };
    out.push(row);
    last.set(row.id, row);
    return row;
  };
  for (const l of logs) {
    const d = readDetail(l.detail);
    const s = (k: string) => (typeof d[k] === 'string' ? d[k] as string : '');
    const current = last.get(l.entityId ?? '');
    const rename = (row: NameHistory, after: string, before = row.name) => {
      if (after && after !== before) row.edits.push({ by: l.who, at: l.at, before, after });
      if (after) row.name = after;
    };
    const decide = (row: NameHistory, result: NameResult) => Object.assign(row, { result, decidedBy: l.who, decidedAt: l.at, reason: s('reason') });

    if (l.action === 'REQUEST_MASTER') {
      // คนที่สองขอชื่อเดียวกันระหว่างรอ ใช้คำขอเดิม
      if (current?.result !== 'PENDING') open(l, s('name'), 'PENDING');
    } else if (l.action === 'APPROVED_MASTER' || l.action === 'REJECTED_MASTER') {
      const asked = s('asked') || s('name');
      const row = current?.result === 'PENDING' ? current : open(l, asked, 'PENDING', s('byName') || '-', s('requestedAt') || l.at);
      rename(row, s('name'), asked);
      decide(row, l.action === 'APPROVED_MASTER' ? 'APPROVED' : 'REJECTED');
    } else if (l.action === 'CREATE_MASTER') {
      // Senior / Head / Admin เพิ่มชื่อที่มีคนขอค้างอยู่ = เปิดใช้คำขอนั้นไปเลย
      if (current?.result === 'PENDING') { rename(current, s('name')); decide(current, 'APPROVED'); } else open(l, s('name'), 'DIRECT');
    } else if (l.action === 'UPDATE_MASTER') {
      const before = s('before');
      if (current) {
        rename(current, s('name'), before || current.name);
        if (current.result === 'PENDING' && d.isActive === true) decide(current, 'APPROVED');
      } else if (before && before !== s('name')) {
        rename(open(l, before, 'EDITED', '-', l.at), s('name'));
      }
    }
  }
  return out;
}

const ROLE_TITLES: Record<string, string> = {
  PAINT: 'Import Officer', FAH: 'Senior Officer', NAMKANG: 'Head Officer', ADMIN: 'Admin',
};
/** "fah (Senior Officer)" */
export const personTitle = (name: string | null, role: string | null) => (name
  ? `${name}${role ? ` (${ROLE_TITLES[role] ?? role})` : ''}` : '-');
