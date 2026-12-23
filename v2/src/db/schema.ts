/**
 * Schema ของ KOLA ERP บน Postgres
 *
 * แปลงตรงจาก SHEET_SCHEMAS ใน Config.gs ของระบบเดิม (25 ตาราง / 275 คอลัมน์)
 * คง id เป็น text แบบเดิม (เช่น JOB-xxxx, USR-xxxx) เพื่อให้ย้ายข้อมูลเก่าเข้ามาได้ตรง ๆ
 * โดยไม่ต้อง map id ใหม่ทั้งระบบ ของใหม่ที่สร้างหลังย้ายค่อยใช้รูปแบบเดิมต่อได้
 *
 * ต่างจากเดิมตรงที่ใส่ index ในคอลัมน์ที่ระบบเดิมต้องอ่านทั้งชีตมา filter เอง
 * ซึ่งเป็นต้นตอที่ทำให้ยิ่งข้อมูลเยอะยิ่งช้าทวีคูณ
 */
import {
  pgTable, text, integer, numeric, boolean, timestamp, date, index, uniqueIndex,
} from 'drizzle-orm/pg-core';

const id = () => text('id').primaryKey();
const createdAt = () => timestamp('created_at', { withTimezone: true }).defaultNow().notNull();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).defaultNow().notNull();

/* ---------------- ผู้ใช้และ session ---------------- */

export const users = pgTable('users', {
  id: id(),
  username: text('username').notNull(),
  passwordHash: text('password_hash').notNull(),
  salt: text('salt').notNull(),
  // legacy = SHA-256 วน 600 รอบแบบระบบเดิม, scrypt = ของใหม่
  // ผู้ใช้ที่ย้ายมาจะถูกอัปเกรดเป็น scrypt อัตโนมัติตอนล็อกอินสำเร็จครั้งแรก
  passwordAlgo: text('password_algo').default('scrypt').notNull(),
  displayName: text('display_name').notNull(),
  /*
   * role คือสิ่งเดียวที่กำหนดสิทธิ์ ส่วน company/department/position เป็นข้อมูลบุคลากร
   *
   * แยกกันเพราะโครงองค์กรเปลี่ยนบ่อยกว่าสิทธิ์ในระบบ ย้ายแผนกหรือเลื่อนตำแหน่ง
   * ไม่ควรทำให้สิทธิ์เปลี่ยนตามไปเอง หน้าเพิ่มผู้ใช้จึงเสนอ role ที่คู่กันให้เป็นค่าตั้งต้น
   * แล้วผู้ดูแลยืนยันอีกที
   */
  role: text('role').notNull(),
  /** บริษัทต้นสังกัด — KOLA หรือบริษัท Partner */
  company: text('company'),
  department: text('department'),
  position: text('position'),
  isActive: boolean('is_active').default(true).notNull(),
  mustChangePassword: boolean('must_change_password').default(true).notNull(),
  failedAttempts: integer('failed_attempts').default(0).notNull(),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  usernameKey: uniqueIndex('users_username_key').on(t.username),
}));

export const sessions = pgTable('sessions', {
  id: id(),
  tokenHash: text('token_hash').notNull(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => ({
  // ระบบเดิมไล่อ่านทุกแถวของชีต _SESSIONS ทุกครั้งที่ตรวจ token
  tokenKey: uniqueIndex('sessions_token_hash_key').on(t.tokenHash),
  userIdx: index('sessions_user_idx').on(t.userId),
  expiresIdx: index('sessions_expires_idx').on(t.expiresAt),
}));

/* ---------------- Master data ---------------- */

/** โครงร่วมของ master ทุกชนิด ใช้ตารางเดียวแยกด้วย type แทน 11 ชีตแยกกัน */
export const masterRecords = pgTable('master_records', {
  id: id(),
  type: text('type').notNull(),           // shippers | consignees | notify | people | ports | terminals | jobTypes | loadingTypes | containerTypes | packageTypes | settings
  code: text('code'),
  name: text('name').notNull(),
  description: text('description'),
  value: text('value'),                    // ใช้เฉพาะ type=settings
  /** ชื่อย่อที่ทะเบียนงานแสดงตามตารางเดิม (MSFZ · KOLA · KMW) — ว่าง = ใช้ชื่อเต็ม */
  shortName: text('short_name'),
  taxId: text('tax_id'),
  address: text('address'),
  contactName: text('contact_name'),
  phone: text('phone'),
  email: text('email'),
  roleName: text('role_name'),
  country: text('country'),
  portId: text('port_id'),
  /** Port Release Partner — กลุ่ม LINE ที่ส่งลิงก์ชุดปล่อย E-Office (อีเมลใช้ช่อง email) */
  lineGroupId: text('line_group_id'),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  typeCodeKey: uniqueIndex('master_type_code_key').on(t.type, t.code),
  typeIdx: index('master_type_idx').on(t.type, t.isActive),
}));

/* ---------------- งานหลัก ---------------- */

export const jobs = pgTable('jobs', {
  id: id(),
  jobNo: text('job_no').notNull(),
  blNo: text('bl_no'),
  vessel: text('vessel'),
  voyage: text('voyage'),
  eta: date('eta'),
  etd: date('etd'),
  etaIsOfficial: boolean('eta_is_official').default(false).notNull(),
  transportDate: date('transport_date'),
  /** เมืองต้นทางบนจดหมายแลก DO — เก็บเป็นข้อความเพราะท่าต้นทางต่างประเทศไม่มีใน Master */
  originPort: text('origin_port'),

  shipperId: text('shipper_id'),
  consigneeId: text('consignee_id'),
  notifyPartyId: text('notify_party_id'),
  loadingTypeId: text('loading_type_id'),
  portId: text('port_id'),
  terminalId: text('terminal_id'),
  personId: text('person_id'),
  jobTypeId: text('job_type_id'),

  status: text('status').notNull(),
  surrenderStatus: text('surrender_status').default('PENDING').notNull(),
  customsStatus: text('customs_status').default('NOT_STARTED').notNull(),
  releaseStatus: text('release_status').default('PENDING').notNull(),
  hasInvoiceAlert: boolean('has_invoice_alert').default(false).notNull(),
  isArchived: boolean('is_archived').default(false).notNull(),

  sourceType: text('source_type'),
  blType: text('bl_type'),
  product: text('product'),
  unitAmount: numeric('unit_amount', { precision: 18, scale: 3 }),
  packageType: text('package_type'),
  grossWeight: numeric('gross_weight', { precision: 18, scale: 3 }),
  goodsValue: numeric('goods_value', { precision: 18, scale: 2 }),
  goodsCurrency: text('goods_currency').default('USD'),
  shipline: text('shipline'),
  /** วันฟรี DEM / DET — null = N/A (ยังไม่ได้กรอก) · FAH ต้องกรอกที่ Upload Invoice of D/O ก่อนส่ง Partner */
  demDays: integer('dem_days'),
  detDays: integer('det_days'),
  /** วันฟรีค่าฝากตู้ที่ท่า (Storage) นับ ETA เป็นวันที่ 1 — ETA 20/11 + 3 วัน = เริ่มมีค่าใช้จ่าย 23/11 */
  storageFreeDays: integer('storage_free_days').default(3).notNull(),
  /** Combine — DEM กับ DET ใช้จำนวนวันเดียวกัน (กดที่หัวข้อ DET ในแผง Upload Invoice of D/O) */
  demDetCombined: boolean('dem_det_combined').default(false).notNull(),
  releasePartner: text('release_partner'),
  customerNote: text('customer_note'),
  /** NAMKANG กดยืนยันข้อมูลลูกค้าแล้ว — ใช้แยกแท็บรออัปเดต/อัปเดตแล้ว */
  customerConfirmedAt: timestamp('customer_confirmed_at', { withTimezone: true }),
  customerConfirmedBy: text('customer_confirmed_by'),
  /*
   * PAINT ส่งมอบชุดเอกสารเดิน E ให้คนเดินเอกสารแล้ว (เลือกหลายรายการได้ที่แท็บ 4)
   * งานออกจาก 4. เตรียมเอกสารเดิน E ไปรออัปโหลดชุดที่เซ็นแล้วที่หน้า Upload ชุดปล่อย E-Office
   */
  eofficeHandoverAt: timestamp('eoffice_handover_at', { withTimezone: true }),
  eofficeHandoverBy: text('eoffice_handover_by'),
  /** PAINT ส่งชุดปล่อย E-Office ให้ Partner แล้ว — ใช้แยกแท็บรอส่ง/ส่งแล้ว */
  eofficeSentAt: timestamp('eoffice_sent_at', { withTimezone: true }),
  eofficeSentBy: text('eoffice_sent_by'),
  /** ขั้นแลก DO — สายเรือที่ใช้เลือกแบบฟอร์มจดหมาย และเวลาที่ทำจดหมายเสร็จ */
  doShippingLine: text('do_shipping_line'),
  doLetterAt: timestamp('do_letter_at', { withTimezone: true }),
  doLetterBy: text('do_letter_by'),
  /*
   * ANN ส่งชุดแลก D/O ให้สายเรือแล้ว — ใช้แยกแท็บรอทำชุดแลก/ส่งแลก DO แล้ว
   *
   * แยกจาก doLetterAt เพราะคนละขั้นกัน doLetterAt แปลว่า "ทำจดหมายเสร็จ"
   * ซึ่งเกิดตั้งแต่ตอนออกจดหมายหรืออัปโหลดจดหมายเอง ยังไม่ได้ส่งไปไหน
   */
  doExchangedAt: timestamp('do_exchanged_at', { withTimezone: true }),
  doExchangedBy: text('do_exchanged_by'),
  /*
   * สายเรืออนุมัติ DO แล้ว (แถบ DO Complete) — ANN กดจากแถบ ส่งแลก DO แล้ว · ย้อนกลับได้ (ล้างเป็น null)
   * Transport Request → SHIPME และป้าย ✓ DO ที่ SHIPME ใช้ช่องนี้ ไม่ใช่ doExchangedAt
   */
  doCompletedAt: timestamp('do_completed_at', { withTimezone: true }),
  doCompletedBy: text('do_completed_by'),
  /*
   * ยอดที่ต้องชำระค่าแลก D/O — MAY กรอกจาก Invoice DO ที่เปิดดูคู่กัน
   *
   * เก็บเป็น numeric เหมือนยอดเงินช่องอื่นของระบบ ไม่ใช่ข้อความ
   * เพราะต้องเอาไปจัดรูปแบบใส่ข้อความเบิกและรวมยอดได้ในภายหลัง
   */
  doPayAmount: numeric('do_pay_amount', { precision: 18, scale: 2 }),
  doPayAmountBy: text('do_pay_amount_by'),
  doPayAmountAt: timestamp('do_pay_amount_at', { withTimezone: true }),
  /*
   * ค่ามัดจำตู้ที่จ่ายไปพร้อมค่าแลก D/O — มีเฉพาะบางงาน ว่างแปลว่าไม่มี
   *
   * แยกช่องจาก doPayAmount ไม่รวมเป็นยอดเดียว เพราะข้อความเบิกต้องเขียนแยกสองยอด
   * (ค่า DO+ค่ามัดจำ) และมัดจำเป็นเงินที่ได้คืนภายหลัง ต้องตามยอดของมันเองได้
   */
  doDepositAmount: numeric('do_deposit_amount', { precision: 18, scale: 2 }),
  /*
   * ค่าอื่น ๆ ที่จ่ายไปพร้อมค่าแลก D/O — MAY เลือก "ค่าอื่นๆ" แล้วระบุหัวข้อเอง
   *
   * ยอดกับหัวข้อมาคู่กันเสมอ ว่างทั้งคู่แปลว่าไม่มี
   * แยกจากมัดจำเพราะมัดจำได้คืน ส่วนค่าอื่น ๆ เป็นค่าใช้จ่ายจริง รายงานต้องแยกคอลัมน์
   */
  doOtherAmount: numeric('do_other_amount', { precision: 18, scale: 2 }),
  doOtherLabel: text('do_other_label'),
  /*
   * MAY คัดลอกข้อความแล้วส่งตั้งเบิกไปแล้ว — ใช้แยกแท็บรอตั้งเบิก/ตั้งเบิกแล้ว
   *
   * แยกจาก doPayAmountAt เพราะคนละขั้น กรอกยอดไว้แล้วยังไม่ได้ส่งตั้งเบิกก็มี
   * เช่นเปิดดูไฟล์กรอกยอดค้างไว้ก่อน แล้วค่อยส่งทีเดียวหลายใบ
   */
  doClaimedAt: timestamp('do_claimed_at', { withTimezone: true }),
  doClaimedBy: text('do_claimed_by'),
  /*
   * ข้อความที่แก้เองบนจดหมายแลก D/O — มีผลเฉพาะจดหมายฉบับนี้
   *
   * แยกจากช่องข้อมูลงานจริง (blNo, eta, vessel) เพราะบางครั้งสายเรือให้แก้ถ้อยคำ
   * บนจดหมายอย่างเดียว ไม่ได้แปลว่าข้อมูลงานผิด ตารางกับใบขนจึงต้องไม่กระเทือน
   * ช่องไหนว่างแปลว่ายังใช้ค่าจากงานตามเดิม
   */
  doLetterBlNo: text('do_letter_bl_no'),
  doLetterOrigin: text('do_letter_origin'),
  doLetterDestination: text('do_letter_destination'),
  doLetterVessel: text('do_letter_vessel'),
  doLetterEta: text('do_letter_eta'),
  /** ยอด "เป็นผู้ที่สำรองจ่ายค่ามัดจำตู้ไปจริง เป็นจำนวนเงิน …" บนจดหมายยืนยันค่ามัดจำของ EVERGREEN */
  doLetterDeposit: text('do_letter_deposit'),

  draftRefNo: text('draft_ref_no'),
  draftStatus: text('draft_status'),
  draftRejectReason: text('draft_reject_reason'),
  draftTaskId: text('draft_task_id'),
  customsTaskId: text('customs_task_id'),

  createdBy: text('created_by'),
  updatedBy: text('updated_by'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  jobNoKey: uniqueIndex('jobs_job_no_key').on(t.jobNo),
  // คิวงานทุกหน้ากรองด้วยสถานะเหล่านี้ ระบบเดิมต้องดึงทั้งชีตมาไล่เอง
  statusIdx: index('jobs_status_idx').on(t.isArchived, t.status),
  customsIdx: index('jobs_customs_idx').on(t.customsStatus),
  draftIdx: index('jobs_draft_idx').on(t.draftStatus),
  etaIdx: index('jobs_eta_idx').on(t.eta),
  blIdx: index('jobs_bl_idx').on(t.blNo),
}));

export const bls = pgTable('bls', {
  id: id(),
  jobId: text('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  blNo: text('bl_no'),
  blType: text('bl_type'),
  marks: text('marks'),
  description: text('description'),
  packageCount: numeric('package_count', { precision: 18, scale: 3 }),
  grossWeight: numeric('gross_weight', { precision: 18, scale: 3 }),
  measurement: text('measurement'),
  shipperId: text('shipper_id'),
  shipperName: text('shipper_name'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ jobIdx: index('bls_job_idx').on(t.jobId) }));

export const containers = pgTable('containers', {
  id: id(),
  jobId: text('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  jobNo: text('job_no'),
  /**
   * เลขประจำตู้ของบริษัท เช่น MU2026080001
   * = รหัส Job Type + ปี ค.ศ. + เดือน + เลขรัน 4 หลัก
   * ห้ามซ้ำ เพราะใช้เป็นตัวผูกค่าใช้จ่ายรายตู้ต่อไป
   */
  runningNo: text('running_no'),
  containerNo: text('container_no'),
  containerType: text('container_type'),
  sealNo: text('seal_no'),
  weight: numeric('weight', { precision: 18, scale: 3 }),
  packageCount: numeric('package_count', { precision: 18, scale: 3 }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  jobIdx: index('containers_job_idx').on(t.jobId),
  runningKey: uniqueIndex('containers_running_key').on(t.runningNo),
}));

/**
 * แพลนลากตู้ — ตู้ละแถว
 *
 * NAMKANG เลือกวันลากตู้ของงานที่ส่ง Partner แล้ว แล้วส่งแพลนให้ MAY ซึ่งจัดการแพลนฝั่ง Partner
 * (เชื่อม ERP SHIPME ภายหลัง) · แยกตารางจาก containers เพราะเป็นงานของคนละฝ่าย
 * และฝั่ง SHIPME จะผูกข้อมูลรถ/คนขับเพิ่มเข้ามาที่แพลน ไม่ใช่ที่ตัวตู้
 *
 * เปลี่ยนวันหลังส่งแล้ว = ส่งใหม่ (ack ถูกล้าง) แพลนกลับไปอยู่ในรายการใหม่ของ MAY
 */
export const haulPlans = pgTable('haul_plans', {
  id: id(),
  jobId: text('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  containerId: text('container_id').notNull().references(() => containers.id, { onDelete: 'cascade' }),
  haulDate: date('haul_date').notNull(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  sentBy: text('sent_by'),
  /** MAY รับแพลนแล้ว */
  ackAt: timestamp('ack_at', { withTimezone: true }),
  ackBy: text('ack_by'),
  /** ส่งเข้า ERP TTN (ทีมจัดรถ) สำเร็จล่าสุด · ttnError = ส่งไม่สำเร็จครั้งล่าสุด ว่างแปลว่าไม่มีปัญหา */
  ttnSentAt: timestamp('ttn_sent_at', { withTimezone: true }),
  ttnError: text('ttn_error'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  containerKey: uniqueIndex('haul_plans_container_key').on(t.containerId),
  jobIdx: index('haul_plans_job_idx').on(t.jobId),
  dateIdx: index('haul_plans_date_idx').on(t.haulDate),
}));

export const files = pgTable('files', {
  id: id(),
  jobId: text('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  category: text('category').notNull(),
  version: integer('version').default(1).notNull(),
  storageKey: text('storage_key').notNull(),   // แทน driveFileId — ชี้ไป Supabase Storage
  legacyDriveFileId: text('legacy_drive_file_id'),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type'),
  sizeBytes: integer('size_bytes'),
  note: text('note'),
  /** Invoice / Slip ของหัวข้อค่าใช้จ่ายแลก DO (do_charges) — หมวด DO_CHARGE_INV · DO_CHARGE_SLIP */
  doChargeId: text('do_charge_id'),
  /** Transaction No. ที่อ่านจาก Slip โอนเงิน — null = ยังไม่เคยอ่าน · '' = อ่านแล้วไม่พบเลข */
  slipTxn: text('slip_txn'),
  changeReason: text('change_reason'),
  isCurrent: boolean('is_current').default(true).notNull(),
  isAcknowledged: boolean('is_acknowledged').default(true).notNull(),
  acknowledgedBy: text('acknowledged_by'),
  acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  supersededBy: text('superseded_by'),
  uploadedBy: text('uploaded_by'),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  // หน้าจอถามเสมอว่า "ไฟล์ปัจจุบันของงานนี้หมวดนี้คืออะไร"
  currentIdx: index('files_current_idx').on(t.jobId, t.category, t.isCurrent),
}));

export const approvals = pgTable('approvals', {
  id: id(),
  jobId: text('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  approvalType: text('approval_type').notNull(),   // AN | FN
  status: text('status').notNull(),                // PENDING | APPROVED | REJECTED
  reason: text('reason'),
  requestedBy: text('requested_by'),
  requestedAt: timestamp('requested_at', { withTimezone: true }).defaultNow().notNull(),
  decidedBy: text('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
}, (t) => ({
  jobTypeIdx: index('approvals_job_type_idx').on(t.jobId, t.approvalType, t.requestedAt),
  statusIdx: index('approvals_status_idx').on(t.approvalType, t.status),
}));

export const statusHistory = pgTable('status_history', {
  id: id(),
  jobId: text('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  fromStatus: text('from_status'),
  toStatus: text('to_status'),
  note: text('note'),
  actorId: text('actor_id'),
  createdAt: createdAt(),
}, (t) => ({ jobIdx: index('status_history_job_idx').on(t.jobId, t.createdAt) }));

export const activityLog = pgTable('activity_log', {
  id: id(),
  userId: text('user_id'),
  action: text('action').notNull(),
  entityType: text('entity_type'),
  entityId: text('entity_id'),
  detail: text('detail'),
  createdAt: createdAt(),
}, (t) => ({ createdIdx: index('activity_created_idx').on(t.createdAt) }));

export const jobSequences = pgTable('job_sequences', {
  id: id(),
  year: text('year').notNull(),
  prefix: text('prefix').notNull(),
  lastNumber: integer('last_number').default(0).notNull(),
  updatedAt: updatedAt(),
}, (t) => ({ key: uniqueIndex('job_sequences_key').on(t.year, t.prefix) }));

/**
 * ค่าใช้จ่ายแลก DO ของงาน — หลายหัวข้อต่อ BL (ค่ามัดจำตู้ · ค่าแลก DO ล่าช้า · ค่า Demurrage · ค่า Detention …)
 *
 * MAY เพิ่มที่แผงยอดชำระ หัวข้อเลือกจาก Master Data (type = doCharges)
 * เก็บชื่อหัวข้อไว้ในแถวด้วย เปลี่ยนชื่อที่ Master Data ภายหลังข้อความเบิก/รายงานเก่ายังอ่านเหมือนเดิม
 * claimedAt ว่าง = ยังไม่ตั้งเบิก — งานที่ตั้งเบิกแล้วเพิ่มค่าใช้จ่ายภายหลังได้ แล้วกดตั้งเบิกเพิ่มเติม
 */
export const doCharges = pgTable('do_charges', {
  id: id(),
  jobId: text('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  topicId: text('topic_id'),
  topicName: text('topic_name').notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  note: text('note'),
  claimedAt: timestamp('claimed_at', { withTimezone: true }),
  claimedBy: text('claimed_by'),
  createdBy: text('created_by'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  jobIdx: index('do_charges_job_idx').on(t.jobId, t.createdAt),
}));

export const doHandoffs = pgTable('do_handoffs', {
  id: id(),
  jobId: text('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  etaOfficial: date('eta_official'),
  transportDate: date('transport_date'),
  portId: text('port_id'),
  terminalId: text('terminal_id'),
  partnerName: text('partner_name'),
  invoiceDoFileId: text('invoice_do_file_id'),
  note: text('note'),
  sentBy: text('sent_by'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  updatedAt: updatedAt(),
}, (t) => ({ jobIdx: index('do_handoffs_job_idx').on(t.jobId) }));

export const customsEntries = pgTable('customs_entries', {
  id: id(),
  jobId: text('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  entryNo: text('entry_no'),
  status: text('status'),
  declarationNo: text('declaration_no'),
  amount: numeric('amount', { precision: 18, scale: 2 }),
  note: text('note'),
  createdBy: text('created_by'),
  filedBy: text('filed_by'),
  filedAt: timestamp('filed_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({ jobIdx: index('customs_entries_job_idx').on(t.jobId) }));

export const inspectionReleases = pgTable('inspection_releases', {
  id: id(),
  jobId: text('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  inspectionRequired: boolean('inspection_required').default(false).notNull(),
  inspectionResult: text('inspection_result'),
  releaseNote: text('release_note'),
  releasedBy: text('released_by'),
  releasedAt: timestamp('released_at', { withTimezone: true }),
  updatedAt: updatedAt(),
}, (t) => ({ jobIdx: index('inspection_releases_job_idx').on(t.jobId) }));

export const eofficeRequests = pgTable('eoffice_requests', {
  id: id(),
  jobId: text('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  jobNo: text('job_no'),
  requestNo: text('request_no').notNull(),
  bookNo: text('book_no'),
  runningNo: text('running_no'),
  requestDate: date('request_date'),
  entryNo: text('entry_no'),
  packageCount: text('package_count'),
  netWeight: text('net_weight'),
  goodsValue: text('goods_value'),
  goodsType: text('goods_type'),
  /** ชื่อคนที่จ่าหน้าถึงในบรรทัด "เรียน คุณ ..." กรอกใหม่ได้ทุกใบ */
  attentionName: text('attention_name'),
  /** เจ้าหน้าที่ในช่องบันทึกการอนุญาต (ซ้ายล่าง): (<คำนำหน้า><attentionName> <นามสกุล>) แล้วตำแหน่งบรรทัดถัดไป */
  officerPrefix: text('officer_prefix'),
  officerSurname: text('officer_surname'),
  officerPosition: text('officer_position'),
  /** ฝ่ายที่ส่ง E ตามท่าเรือ "ฝศ,สบศ" เช่น 3,1 (lib/eoffice-officer sectionForTerminal) */
  sectionCode: text('section_code'),
  storageKey: text('storage_key'),
  fileRecordId: text('file_record_id'),
  createdBy: text('created_by'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  jobKey: uniqueIndex('eoffice_requests_job_key').on(t.jobId),
  requestNoKey: uniqueIndex('eoffice_requests_no_key').on(t.requestNo),
}));

/** คิวงานของ Automation Hub ย้ายมาอยู่ตารางเดียวกัน ไม่ต้องมีเว็บแยกอีก */
export const automationTasks = pgTable('automation_tasks', {
  id: id(),
  type: text('type').notNull(),            // DRAFT_ENTRY | CUSTOMS_ENTRY
  status: text('status').notNull(),        // QUEUED | PROCESSING | DONE | ERROR
  jobId: text('job_id').references(() => jobs.id, { onDelete: 'cascade' }),
  payload: text('payload'),
  inputStorageKey: text('input_storage_key'),
  inputFileName: text('input_file_name'),
  resultRefNo: text('result_ref_no'),
  resultEntryNo: text('result_entry_no'),
  resultStorageKey: text('result_storage_key'),
  resultFileName: text('result_file_name'),
  error: text('error'),
  /** งาน CUSTOMS_ENTRY: สถานะล่าสุดที่ตัว monitor เห็นใน NETBAY (ACCEPT, REJECT, …) และเวลาที่เช็ก */
  externalStatus: text('external_status'),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  attempts: integer('attempts').default(0).notNull(),
  claimedBy: text('claimed_by'),
  claimedAt: timestamp('claimed_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => ({
  queueIdx: index('automation_queue_idx').on(t.type, t.status, t.createdAt),
  jobIdx: index('automation_job_idx').on(t.jobId),
}));

/* ---------------- เลขเครื่อง (worker สร้าง Draft ใบขน) ---------------- */

/**
 * เลขเครื่อง 7 หลักที่ออกไปแล้ว — ย้ายมาจาก engine.db (SQLite) ของโปรแกรม imp
 * ซึ่งโครงเหมือนตาราง APP_RANDOM_ENG บน SQL Server ของโปรแกรมเก่า
 *
 * เลขใหม่ต้องไม่ซ้ำกับ random_eng ใด ๆ ทั้งตาราง (ข้อมูลเก่าบางเลขอาจผูกหลาย chassis จึงไม่ใช้ unique บนเลขอย่างเดียว)
 * ออกเลขผ่าน issueEngineNumbers() เท่านั้น — ล็อกทั้งตารางใน transaction เดียว worker หลายเครื่องจึงไม่ได้เลขซ้ำกัน
 * สร้างด้วย scripts/migrate-engine-numbers.ts
 */
export const engineNumbers = pgTable('engine_numbers', {
  id: id(),
  number: text('random_eng').notNull(),        // เลขสุ่ม 7 หลัก
  fullEngine: text('full_eng'),                // เลขเครื่องเต็ม เช่น HR15-4810731
  chassis: text('chassis').notNull(),
  dateRan: text('date_ran'),                   // 'YYYY-MM-DD HH:MM:SS' เวลาไทย (ข้อมูลเก่าจาก SQL Server เป็นข้อความ)
  blNo: text('bl_no'),
  invoiceNo: text('invoice_no'),
  sourceFile: text('source_file'),
  jobId: text('job_id'),
  taskId: text('task_id'),
  createdAt: createdAt(),
}, (t) => ({
  numberChassisKey: uniqueIndex('engine_numbers_number_chassis_key').on(t.number, t.chassis),
  chassisIdx: index('engine_numbers_chassis_idx').on(t.chassis),
}));

/**
 * Waiting BL — BL ที่ลูกค้าแจ้งมาทางอื่น (LINE / โทร / อีเมลลูกค้า) ก่อนที่ Arrival Notice จากสายเรือจะมา
 *
 * NAMKANG / FAH กรอกข้อมูลคร่าว ๆ ไว้ก่อน พอ PAINT รับ AN ที่เลข BL ตรงกัน หน้ารับงานจะเตือน
 * และเมื่อ NAMKANG อนุมัติ AN ของงานนั้นเข้าตารางหลัก รายการจะถูกปิด (resolved_at) หายจากรายการรอ
 * เก็บแถวไว้ไม่ลบจริง จะได้ย้อนดูได้ว่าใครแจ้งอะไรไว้
 */
export const waitingBls = pgTable('waiting_bls', {
  id: id(),
  blNo: text('bl_no').notNull(),
  /** เลข BL แบบตัวใหญ่ไม่มีช่องว่าง — ใช้จับคู่กับงาน */
  blKey: text('bl_key').notNull(),
  customer: text('customer'),
  shipper: text('shipper'),
  vessel: text('vessel'),
  voyage: text('voyage'),
  eta: date('eta'),
  containerNos: text('container_nos'),
  product: text('product'),
  /** ช่องทางที่ได้ข้อมูลมา เช่น LINE · โทรศัพท์ · อีเมลลูกค้า */
  channel: text('channel'),
  note: text('note'),
  createdBy: text('created_by'),
  createdAt: createdAt(),
  updatedBy: text('updated_by'),
  updatedAt: updatedAt(),
  /** NAMKANG อนุมัติ AN ของงานที่ BL ตรงกันแล้ว = เข้าตารางหลัก */
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolvedJobId: text('resolved_job_id'),
  /** ลบออกเองโดยไม่ได้เข้าตารางหลัก (เช่น ลูกค้ายกเลิก) */
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  cancelledBy: text('cancelled_by'),
}, (t) => ({
  keyIdx: index('waiting_bls_key_idx').on(t.blKey),
  openIdx: index('waiting_bls_open_idx').on(t.resolvedAt, t.cancelledAt),
}));

/* ---------------- Sale: ราคาเก็บลูกค้า + ค่าใช้จ่ายพิเศษจาก SHIPME ---------------- */

/**
 * ราคาที่ Sale กำหนดเก็บลูกค้าของงานหนึ่ง (หัว) — confirmed_at มีค่า = ยืนยันแล้ว ยิงใบขนได้
 * รายการราคาอยู่ที่ job_price_lines · total เก็บซ้ำไว้ให้ตารางรายการอ่านได้โดยไม่ต้องรวมใหม่
 */
export const jobPriceSets = pgTable('job_price_sets', {
  jobId: text('job_id').primaryKey().references(() => jobs.id, { onDelete: 'cascade' }),
  currency: text('currency').default('THB').notNull(),
  total: numeric('total', { precision: 18, scale: 2 }).default('0').notNull(),
  note: text('note'),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  confirmedBy: text('confirmed_by'),
  updatedBy: text('updated_by'),
  updatedAt: updatedAt(),
});

export const jobPriceLines = pgTable('job_price_lines', {
  id: id(),
  jobId: text('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  lineNo: integer('line_no').notNull(),
  description: text('description').notNull(),
  /** CONTAINER = ต่อตู้ · JOB = ต่องาน */
  unit: text('unit').notNull(),
  quantity: numeric('quantity', { precision: 12, scale: 2 }).notNull(),
  unitPrice: numeric('unit_price', { precision: 18, scale: 2 }).notNull(),
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
}, (t) => ({ jobIdx: index('job_price_lines_job_idx').on(t.jobId, t.lineNo) }));

/**
 * ค่าใช้จ่ายพิเศษที่ ERP SHIPME ส่งมา (หนึ่งชุดใบแจ้งหนี้ของ BL หนึ่งใบ) และผลการเจรจาของ Sale
 * สถานะ: NEW (เพิ่งรับ) → NEGOTIATING (Sale บันทึกแล้ว) → SUBMITTED (ส่งให้ Supervisor) → APPROVED / RETURNED
 */
export const specialCharges = pgTable('special_charges', {
  id: id(),
  /** เลขชุดจาก SHIPME — ส่งซ้ำด้วยเลขเดิม = อัปเดตชุดเดิม ไม่สร้างใหม่ */
  shipmeBatchId: text('shipme_batch_id').notNull(),
  blNo: text('bl_no').notNull(),
  jobId: text('job_id'),
  invoiceNo: text('invoice_no'),
  issuedAt: timestamp('issued_at', { withTimezone: true }),
  currency: text('currency').default('THB').notNull(),
  requestedTotal: numeric('requested_total', { precision: 18, scale: 2 }).default('0').notNull(),
  agreedTotal: numeric('agreed_total', { precision: 18, scale: 2 }),
  shipmeNote: text('shipme_note'),
  status: text('status').default('NEW').notNull(),
  saleNote: text('sale_note'),
  saleBy: text('sale_by'),
  saleAt: timestamp('sale_at', { withTimezone: true }),
  reviewNote: text('review_note'),
  reviewBy: text('review_by'),
  reviewAt: timestamp('review_at', { withTimezone: true }),
  receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: updatedAt(),
}, (t) => ({
  batchKey: uniqueIndex('special_charges_batch_key').on(t.shipmeBatchId),
  statusIdx: index('special_charges_status_idx').on(t.status),
}));

export const specialChargeItems = pgTable('special_charge_items', {
  id: id(),
  chargeId: text('charge_id').notNull().references(() => specialCharges.id, { onDelete: 'cascade' }),
  lineNo: integer('line_no').notNull(),
  code: text('code'),
  description: text('description').notNull(),
  quantity: numeric('quantity', { precision: 12, scale: 2 }).default('1').notNull(),
  requestedAmount: numeric('requested_amount', { precision: 18, scale: 2 }).notNull(),
  agreedAmount: numeric('agreed_amount', { precision: 18, scale: 2 }),
  shipmeNote: text('shipme_note'),
  saleNote: text('sale_note'),
}, (t) => ({ chargeIdx: index('special_charge_items_charge_idx').on(t.chargeId, t.lineNo) }));

/** รูป/ไฟล์แนบ — SHIPME ส่งมากับชุด หรือหลักฐานการเจรจาที่ Sale แนบเอง */
export const specialChargeFiles = pgTable('special_charge_files', {
  id: id(),
  chargeId: text('charge_id').notNull().references(() => specialCharges.id, { onDelete: 'cascade' }),
  /** SHIPME = มากับข้อมูลจาก ERP SHIPME · SALE = หลักฐานที่ Sale แนบ */
  source: text('source').notNull(),
  storageKey: text('storage_key').notNull(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type'),
  sizeBytes: integer('size_bytes'),
  note: text('note'),
  uploadedBy: text('uploaded_by'),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({ chargeIdx: index('special_charge_files_charge_idx').on(t.chargeId) }));

/* ---------------- ACCOUNT: Total cost ราย BL จาก ERP SHIPME ---------------- */

/**
 * ค่าใช้จ่ายของ BL หนึ่งใบตามที่ SHIPME ส่งมาตอนจัดชุดใบแจ้งหนี้ ADV (สเปก: docs/SHIPME-COSTS-API.md)
 * BL ละแถว (bl_key ไม่ซ้ำ) — ส่งซ้ำ = แทนรายการทั้งหมดของ BL นั้นด้วยชุดล่าสุด
 * จัดหมวด / หัก ณ ที่จ่าย คิดตอนอ่าน (src/lib/total-cost/cost.ts) ไม่ได้เก็บผลไว้
 */
export const shipmeCosts = pgTable('shipme_costs', {
  id: id(),
  blKey: text('bl_key').notNull(),
  blNo: text('bl_no').notNull(),
  jobId: text('job_id'),
  customer: text('customer'),
  batchName: text('batch_name'),
  /** [{ number, kind, issueDate, batchName }] ใบแจ้งหนี้ ADV ของ BL ที่ส่งมาครั้งล่าสุด */
  invoicesJson: text('invoices_json').default('[]').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: updatedAt(),
}, (t) => ({
  blIdx: uniqueIndex('shipme_costs_bl_key').on(t.blKey),
  updatedIdx: index('shipme_costs_updated_idx').on(t.updatedAt),
}));

export const shipmeCostLines = pgTable('shipme_cost_lines', {
  id: id(),
  costId: text('cost_id').notNull().references(() => shipmeCosts.id, { onDelete: 'cascade' }),
  lineNo: integer('line_no').notNull(),
  /** INVOICE = ใบแจ้งหนี้ ADV · SETTLEMENT = ใบปิดบัญชีชิปปิ้ง · TRANSPORT = ชีตงานขนส่ง */
  source: text('source').notNull(),
  /** เลขที่ใบแจ้งหนี้ / ชื่อใบปิดบัญชี */
  ref: text('ref'),
  /** V / NV ของใบแจ้งหนี้ */
  kind: text('kind'),
  /** คีย์ช่องฝั่ง SHIPME (เช่น overtime, seal) */
  sourceKey: text('source_key'),
  label: text('label').notNull(),
  /** ยอดก่อน VAT */
  amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
  vat: numeric('vat', { precision: 18, scale: 2 }).default('0').notNull(),
  note: text('note'),
}, (t) => ({ costIdx: index('shipme_cost_lines_cost_idx').on(t.costId, t.lineNo) }));

/**
 * Transport Request → SHIPME (เมนูชั่วคราวของ MAY) — สิ่งที่ส่งไปตารางขนส่ง SHIPME ล่าสุดของแต่ละ BL
 * ใช้บอกสถานะ "ส่งแล้ว" และเทียบว่าแก้อะไร (เพิ่ม / แก้ / ย้ายวัน / ลบ) · ลบ BL = ลบแถว (ประวัติอยู่ที่ shipme_transport_changes)
 * สเปก: docs/superpowers/specs/2026-12-02-transport-request-sent-status-and-edits-design.md (root ของ repo)
 */
export const shipmeTransportSent = pgTable('shipme_transport_sent', {
  /** keyOf(BL) — ตัวตนของงาน: BL เดิมต่างวัน = ย้ายวัน */
  blKey: text('bl_key').primaryKey(),
  bl: text('bl').notNull(),
  source: text('source').notNull(),
  transportDate: text('transport_date').notNull(),
  eta: text('eta').default('').notNull(),
  customer: text('customer').default('').notNull(),
  /** JSON array ของเลขตู้ */
  containers: text('containers').default('[]').notNull(),
  quantity: integer('quantity').default(0).notNull(),
  vessel: text('vessel').default('').notNull(),
  vesselName: text('vessel_name').default('').notNull(),
  port: text('port').default('').notNull(),
  jobId: text('job_id'),
  /** คอลัมน์ CUSTOMER / WEIGHT ของชีต (ไป ERP TTN) — null = สำเนาก่อนมีคอลัมน์นี้ (ยังไม่เคยจำค่า) */
  sheetCustomer: text('sheet_customer'),
  weightKg: text('weight_kg'),
  sentAt: timestamp('sent_at', { withTimezone: true }).defaultNow().notNull(),
  sentBy: text('sent_by').default('').notNull(),
  /*
   * หน้ากลางแพลนลากตู้ (/tr/plan/<key> · transport-request/hub.ts · สเปก 2026-12-08-plan-hub-design.md)
   * waiting = รอ KOLA คอนเฟิร์ม ยังไม่ส่งปลายทาง · confirmed = ส่งปลายทางแล้ว (ค่าของแถว = ค่าที่ปลายทางถือ)
   * cancel_requested = ขอยกเลิก รอปลายทางรับทราบครบแล้วลบแถว
   */
  status: text('status').default('confirmed').notNull(),
  /** คอลัมน์ ท่าส่งออก ของชีต TRANSIT (ปลายทาง) — null = ยังไม่เคยจำค่า */
  destination: text('destination'),
  /** JSON PendingEdit — การแก้ไขของ BL ที่ confirmed แล้ว รอกด Confirm ที่หน้ากลาง · null = ไม่มี */
  pending: text('pending'),
  /** ติ๊ก "ลดออกจากแพลน" ที่เมนูส่ง — ไม่อยู่ในชีตแล้ว (ยังไม่ได้ขอยกเลิก) */
  missing: boolean('missing').default(false).notNull(),
  cancelReason: text('cancel_reason').default('').notNull(),
  /** รอบการส่งของคำขอยกเลิก — ปลายทางของรอบนี้รับทราบครบ = ลบแถว */
  cancelBatchId: text('cancel_batch_id'),
  statusAt: timestamp('status_at', { withTimezone: true }),
  statusBy: text('status_by').default('').notNull(),
}, (t) => ({ dateIdx: index('shipme_transport_sent_date_idx').on(t.transportDate) }));

/**
 * ประวัติตู้ตกค้าง — KOLA รับทราบตกค้าง 1 ครั้งต่อ BL = 1 แถว (transport-request/carry.ts) · id = id ของเหตุการณ์ใน shipme_carries
 * เขียน / ลบตอนกดรับทราบ (shipme-carry-store.ackCarries) · ยกเลิกตกค้าง = ลบแถวของครั้งนั้น
 */
export const planCarryovers = pgTable('plan_carryovers', {
  id: id(),
  blKey: text('bl_key').notNull(),
  bl: text('bl').notNull(),
  fromDate: text('from_date').notNull(),
  toDate: text('to_date').notNull(),
  reason: text('reason').notNull(),
  /** JSON RowValues — ค่าของแถวที่วันเดิมตอนที่ค้าง (แถวเทา) */
  row: text('row').notNull(),
  batchId: text('batch_id').notNull(),
  by: text('by').notNull(),
  at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
  /** false = ปลายทางยืนยันยกเลิก BL แล้ว ไม่นับเป็นครั้งที่ตกค้างอีก (แถวเทายังแสดง) */
  open: boolean('open').default(true).notNull(),
}, (t) => ({ keyIdx: index('plan_carryovers_bl_key_idx').on(t.blKey), fromIdx: index('plan_carryovers_from_date_idx').on(t.fromDate) }));

/**
 * เหตุการณ์ตู้ตกค้าง / ยกเลิกตกค้างที่ ERP SHIPME กด (สเปก 2026-12-23-shipme-carryover-design.md · transport-request/shipme-carry-store.ts)
 * รับครั้งแรก = เกิดรอบส่งต่อ ERP TTN ทันที (batch_id → transport_rounds) · แถวของหน้ากลางย้ายวันเมื่อ Head Officer กดรับทราบ
 */
export const shipmeCarries = pgTable('shipme_carries', {
  /** id ของเหตุการณ์ฝั่ง SHIPME — รับซ้ำไม่ได้ */
  id: id(),
  /** carry | undo (ref_id = เหตุการณ์ที่ถูกยกเลิก) */
  kind: text('kind').notNull(),
  refId: text('ref_id').default('').notNull(),
  blKey: text('bl_key').notNull(),
  bl: text('bl').notNull(),
  fromDate: text('from_date').notNull(),
  toDate: text('to_date').notNull(),
  reason: text('reason').default('').notNull(),
  /** คนที่กดที่ SHIPME */
  by: text('by').default('').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull(),
  boxes: integer('boxes').default(0).notNull(),
  batchId: text('batch_id').default('').notNull(),
  /** pending | acked | none (BL ไม่ได้ Confirmed ในหน้ากลาง — ไม่ส่ง TTN) */
  state: text('state').notNull(),
  detail: text('detail').default('').notNull(),
  /** ทำไมไม่มีอะไรส่ง TTN (เช่น ยังไม่มีเลขตู้) */
  ttnNote: text('ttn_note').default('').notNull(),
  ackedAt: timestamp('acked_at', { withTimezone: true }),
  ackedBy: text('acked_by').default('').notNull(),
  /** JSON สถานะที่รายงานกลับ SHIPME ล่าสุด — ต่างจากตอนนี้ = ต้องรายงานใหม่ */
  reported: text('reported').default('').notNull(),
}, (t) => ({ keyIdx: index('shipme_carries_bl_key_idx').on(t.blKey), stateIdx: index('shipme_carries_state_idx').on(t.state) }));

/** เครื่องที่กด "เปิดการแจ้งเตือน" ที่หน้ากลางแพลนลากตู้ (Web push · lib/push/plan-push.ts) */
export const planPushSubscriptions = pgTable('plan_push_subscriptions', {
  endpoint: text('endpoint').primaryKey(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  ua: text('ua').default('').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** แถวเดียว (id = 1) — เวลาที่ถามสถานะรอบการส่งจากปลายทางล่าสุด ใช้กันถี่ (transport-request/hub-sync.ts) */
export const planHubState = pgTable('plan_hub_state', {
  id: integer('id').primaryKey(),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
});

/**
 * รอบการส่งแพลนลากตู้ (1 แถวต่อการกดส่ง 1 ครั้ง · batch_id เดียวกับ shipme_transport_changes)
 * เก็บรายการที่ส่งให้แต่ละปลายทาง + สถานะ: ส่งถึงหรือยัง · ปลายทางกดรับทราบแล้วหรือยัง (transport-request/rounds.ts)
 */
export const transportRounds = pgTable('transport_rounds', {
  batchId: text('batch_id').primaryKey(),
  at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
  by: text('by').default('').notNull(),
  /** JSON array ของรายการ (ShipmeOp[] / TtnOp[]) */
  shipmeOps: text('shipme_ops').default('[]').notNull(),
  ttnOps: text('ttn_ops').default('[]').notNull(),
  /** none | queued | failed | pending | acked */
  shipmeState: text('shipme_state').default('none').notNull(),
  shipmeDetail: text('shipme_detail').default('').notNull(),
  shipmeAckedAt: timestamp('shipme_acked_at', { withTimezone: true }),
  shipmeAckedBy: text('shipme_acked_by').default('').notNull(),
  ttnState: text('ttn_state').default('none').notNull(),
  ttnDetail: text('ttn_detail').default('').notNull(),
  ttnAckedAt: timestamp('ttn_acked_at', { withTimezone: true }),
  ttnAckedBy: text('ttn_acked_by').default('').notNull(),
}, (t) => ({ atIdx: index('transport_rounds_at_idx').on(t.at) }));

/** ประวัติการส่ง / แก้ไข — 1 แถวต่อ BL ต่อครั้งที่ส่ง (batch_id เดียวกัน = กดส่งครั้งเดียวกัน) */
export const shipmeTransportChanges = pgTable('shipme_transport_changes', {
  id: id(),
  batchId: text('batch_id').notNull(),
  at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
  by: text('by').notNull(),
  /** add | edit | move | remove */
  action: text('action').notNull(),
  bl: text('bl').notNull(),
  source: text('source').default('').notNull(),
  transportDate: text('transport_date').default('').notNull(),
  /** วันเดิม (เฉพาะ move) */
  fromDate: text('from_date').default('').notNull(),
  /** JSON { ช่อง: [เดิม, ใหม่] } */
  fields: text('fields').default('{}').notNull(),
  /** ส่ง LINE สำเร็จไหม (null = ไม่ได้ส่ง / ยังไม่ตั้ง OA) */
  lineOk: boolean('line_ok'),
}, (t) => ({
  atIdx: index('shipme_transport_changes_at_idx').on(t.at),
  dateIdx: index('shipme_transport_changes_date_idx').on(t.transportDate),
  batchIdx: index('shipme_transport_changes_batch_idx').on(t.batchId),
}));
