import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { ActionAlert } from '@/components/ActionAlert';
import { AssistantChat } from '@/components/AssistantChat';
import { JobTracker } from '@/components/JobTracker';
import { DisclosureBehavior } from '@/components/Interactions';
import { SideNav } from '@/components/SideNav';
import { SidebarToggle } from '@/components/SidebarToggle';
import { currentUser, logout, roleAllows } from '@/lib/auth';
import { homePageFor } from '@/lib/home-page';
import { navCounts } from '@/lib/queries/dashboard';

export const dynamic = 'force-dynamic';

/**
 * เมนูซ้าย — จัดกลุ่มตามบทบาทเหมือนระบบเดิม
 *
 * แต่ละกลุ่มมีจุดสีประจำตัวเพื่อให้กวาดตาหาแถบของตัวเองเจอทันที
 * และมีตัวเลขงานค้างท้ายเมนู ใช้เกณฑ์เดียวกับ navCount() ของเดิม
 * ADMIN เห็นทุกกลุ่ม
 */
type NavItem = { href: string; label: string; count?: keyof Awaited<ReturnType<typeof navCounts>> };
type NavGroup = {
  label: string; color: string; roles: string[]; items: NavItem[];
  /** role ที่ไม่ต้องเห็นกลุ่มนี้ ใช้กับกลุ่มที่เปิดให้ทุกคน (roles ว่าง) แต่มีข้อยกเว้น */
  hideFor?: string[];
  /** เมนูย่อยของกลุ่มก่อนหน้า — แสดงเยื้องเข้าไป */
  sub?: boolean;
};

const NAV: NavGroup[] = [
  {
    /*
     * ANN · MAY · ACCOUNT เป็นพนักงาน SHIPME ที่รับงานต่อเป็นช่วง ๆ ไม่ได้ดูแลงานทั้งระบบ
     * ภาพรวมงานกับทะเบียนงานเป็นมุมของฝั่ง KOLA จึงไม่ต้องมีในเมนูของสองคนนี้
     * เมนูสั้นลงเหลือเฉพาะงานของตัวเอง ซึ่งช่วยมากตอนใช้บนมือถือ
     */
    label: 'Import Dept.', color: '#a4a097', roles: [], hideFor: ['ANN', 'MAY', 'SHIPME_STAFF', 'ACCOUNT', 'SALE', 'SALE_SUPERVISOR'],
    items: [
      { href: '/overview', label: 'Dashboard' },
      { href: '/jobs', label: 'Bookings table' },
      { href: '/library', label: 'Import doc WH' },
    ],
  },
  /*
   * ชื่อกลุ่มเป็นตำแหน่งงาน ไม่ใช่ชื่อคน — role ในระบบยังเป็น PAINT / FAH / NAMKANG เหมือนเดิม
   *   Import Officer = PAINT · Senior Officer = FAH · Head Officer = NAMKANG
   */
  {
    label: 'Import Officer', color: '#0075de', roles: ['PAINT'],
    items: [
      { href: '/pending', label: 'Pending jobs', count: 'openJobs' },
      { href: '/paint/eoffice-signed', label: 'Submit (Signed) E-office Doc', count: 'eofficeSignedWait' },
      { href: '/paint/cargo-invoice', label: 'Create Cargo Invoice' },
      { href: '/automation', label: 'คิว Automation', count: 'queue' },
    ],
  },
  {
    label: 'Senior Officer', color: '#dd5b00', roles: ['FAH'],
    items: [
      { href: '/waiting-list', label: 'Waiting list', count: 'waitingList' },
      { href: '/fah/pending', label: 'Pending Jobs', count: 'seniorPending' },
      { href: '/nam/approve', label: 'Approve B/L', count: 'pendingAn' },
      { href: '/name-requests', label: 'Approve Shipper / Consignee / Notify / Client', count: 'nameRequests' },
      { href: '/fah/do', label: 'Upload Invoice of D/O', count: 'fahDoWait' },
      { href: '/fah/draft', label: 'Submit import decl.', count: 'draftReview' },
      // ตารางขนส่งของ ERP SHIPME — อ่านอย่างเดียว ไม่มีค่าใช้จ่าย (ผู้ใช้กำหนด 3 ธ.ค. 69)
      { href: '/shipme-transport', label: 'ตารางขนส่ง ERP SHIPME' },
      // BL ที่ลูกค้าแจ้งมาทางอื่น (กรอกคร่าว ๆ) — รายการเดียวกับของ Head Officer
    ],
  },
  {
    label: 'Head Officer', color: '#1aae39', roles: ['NAMKANG'],
    items: [
      { href: '/waiting-list', label: 'Waiting list', count: 'waitingList' },
      { href: '/nam/pending', label: 'Pending Jobs', count: 'headPending' },
      { href: '/nam/approve', label: 'Approve B/L', count: 'pendingAn' },
      { href: '/name-requests', label: 'Approve Shipper / Consignee / Notify / Client', count: 'nameRequests' },
      { href: '/nam/customer', label: 'Upload cargo Invoice', count: 'namCustomerWait' },
      { href: '/nam/haul', label: 'Transport Request', count: 'haulWait' },
      // ชั่วคราว — ระหว่างที่ KOLA ยังส่งแพลนลากตู้ / ใบขน / E-Office ให้ SHIPME เองไม่ได้ (docs/SHIPME-TRANSPORT-REQUEST.md)
      { href: '/nam/transport-request', label: 'ส่ง Transport Request → SHIPME (ชั่วคราว)' },
      { href: '/nam/transport-docs', label: 'อัปใบขน / E-Office → SHIPME (ชั่วคราว)' },
      // ชั่วคราว — ทดสอบส่งแพลนลากตู้เข้า ERP TTN เป็นงานทดสอบ ไม่บันทึกแพลนฝั่ง KOLA (docs/TTN-TEST-PLAN.md)
      { href: '/nam/ttn-test', label: 'ทดสอบส่งแพลน → ERP TTN (ชั่วคราว)' },
      { href: '/shipme-transport', label: 'ตารางขนส่ง ERP SHIPME' },
    ],
  },
  {
    // เมนูย่อยของ Head Officer — งาน Other cargo (Job Type MO / TO) ที่ทำเองทั้งเส้นโดยไม่ต้องมีใครอนุมัติ
    label: 'Other job', color: '#1aae39', roles: ['NAMKANG'], sub: true,
    items: [
      { href: '/other/msfz', label: 'Other cargo, import decl. (MSFZ)', count: 'otherMsfz' },
      { href: '/other/transit', label: 'Other cargo, import decl. (Transit)', count: 'otherTransit' },
    ],
  },
  {
    // ฝ่ายขาย — ราคาเก็บลูกค้า (ต้องยืนยันก่อนยิงใบขน) และเจรจาค่าใช้จ่ายพิเศษกับ SHIPME
    label: 'Sale Officer', color: '#8e24aa', roles: ['SALE', 'SALE_SUPERVISOR'],
    items: [
      { href: '/sale/pricing', label: 'กำหนดราคา', count: 'salePricingWait' },
      { href: '/sale/charges', label: 'ค่าใช้จ่ายพิเศษ SHIPME', count: 'saleChargesTodo' },
    ],
  },
  {
    label: 'Sale Supervisor', color: '#8e24aa', roles: ['SALE_SUPERVISOR'],
    items: [
      { href: '/sale/charges?tab=review', label: 'ตรวจสอบการเจรจา', count: 'saleChargesReview' },
    ],
  },
  {
    label: 'ANN', color: '#7b3fe4', roles: ['ANN'],
    items: [
      { href: '/do-exchange', label: 'จัดการแลก DO', count: 'doExchangeWait' },
    ],
  },
  {
    label: 'MAY', color: '#c2185b', roles: ['MAY'],
    items: [
      // นับงานที่ MAY ยังไม่ได้ตั้งเบิก ไม่ใช่คิวของ ANN — สองคิวนี้ไม่เท่ากันเมื่อ ANN ส่งแลกไปก่อน
      { href: '/may/do-pay', label: 'รอแลก DO — ยอดชำระ', count: 'mayClaimWait' },
      { href: '/may/do-slips', label: 'อัป Slip ค่าแลก DO หลายรูป' },
    ],
  },
  {
    label: 'ACCOUNT', color: '#00838f', roles: ['ACCOUNT'],
    items: [
      { href: '/account/invoice-print', label: 'พิมพ์ Invoice DO' },
      { href: '/account/do-files', label: 'ดึง Slip ค่าแลก DO' },
      { href: '/account/total-cost', label: 'Total cost' },
    ],
  },
  {
    label: 'SYSTEM', color: '#793400', roles: ['ADMIN'],
    items: [
      { href: '/master', label: 'Master Data' },
      { href: '/approval-report', label: 'รายงานอนุมัติ / แก้ไข' },
      { href: '/sheet-audit', label: 'ตรวจข้อมูลกับชีต' },
      { href: '/intake/an?tab=import', label: 'นำเข้า Shipment Detail' },
      { href: '/intake/an?tab=attach', label: 'แนบไฟล์ AN/BL เข้างาน' },
    ],
  },
];

/** โครงเมนูที่ยังไม่มีตัวเลข ใช้แสดงทันทีระหว่างรอ navCounts() */
function groupsWithoutCounts(visible: NavGroup[]) {
  return visible.map((group) => ({
    label: group.label,
    color: group.color,
    sub: group.sub,
    items: group.items.map((item) => ({
      href: item.href,
      label: item.label,
      count: 0,
      countKey: item.count,
    })),
  }));
}

/**
 * เมนูพร้อมตัวเลขงานค้าง
 *
 * แยกออกมาเป็น component ของตัวเองเพื่อให้ await อยู่ใต้ Suspense
 * เดิม layout await navCounts() ก่อนคืน JSX ทำให้ query ของ layout กับของหน้า
 * ต่อคิวกันแทนที่จะวิ่งขนานกัน ทุกหน้าจึงช้าขึ้นเท่ากับเวลาของ navCounts()
 */
async function NavWithCounts({ visible }: { visible: NavGroup[] }) {
  const counts = await navCounts();
  return (
    <SideNav
      groups={visible.map((group) => ({
        label: group.label,
        color: group.color,
        sub: group.sub,
        items: group.items.map((item) => ({
          href: item.href,
          label: item.label,
          count: item.count ? counts[item.count] : 0,
          // ส่งชื่อค่าไปด้วย เมนูจะได้ดึงตัวเลขใหม่เองหลังข้อมูลเปลี่ยน
          countKey: item.count,
        })),
      }))}
    />
  );
}

async function signOut() {
  'use server';
  await logout();
  redirect('/login');
}

/** ปุ่มผู้ช่วย "ถาม KOLA" — ซ่อนไว้ตามที่ทีมขอ (โค้ดยังอยู่ครบ) */
const SHOW_ASSISTANT = false;

export default async function AppLayout({
  children, drawer,
}: {
  children: React.ReactNode;
  /** แผงสรุปงานที่กางทับหน้าเดิม ว่างไว้ตอนไม่มีอะไรเปิดอยู่ */
  drawer: React.ReactNode;
}) {
  const user = await currentUser();
  if (!user) redirect('/login');


  /*
   * ADMIN เห็นทุกกลุ่มตามเดิม hideFor จึงเช็คจาก role ตรง ๆ ไม่ผ่าน roleAllows
   * ไม่งั้น ADMIN จะโดนซ่อนไปด้วยเพราะ roleAllows คืนจริงให้ ADMIN เสมอ
   */
  const visible = NAV.filter(
    (g) =>
      !g.hideFor?.includes(user.role)
      && (g.roles.length === 0 || roleAllows(user.role, g.roles)),
  );

  return (
    <div className="app-shell">
      {/*
        ปุ่มซ่อน/แสดงเมนูอยู่นอกแถบเมนู เพราะตอนซ่อนแล้วแถบหายไปทั้งอัน
        ถ้าปุ่มอยู่ข้างในจะหายตามไปด้วยจนกดกลับมาไม่ได้
      */}
      <SidebarToggle />

      <aside className="sidebar">
        <div className="sidebar-brand">
          {/*
            โลโก้จริงแทนตัวอักษร K ที่วาดด้วย CSS
            ใช้ <img> ธรรมดาไม่ใช่ next/image เพราะเป็นไฟล์ขนาดคงที่ในเมนู
            ไม่ได้ต้องการการย่อขยายตามจอ และ next/image จะเพิ่มงานให้เซิร์ฟเวอร์เปล่า ๆ
          */}
          <img className="brand-mark small" src="/icon-96.png" alt="" width={34} height={34} />
          <div>
            <strong>KOLA ERP</strong>
            <span>Import Operations</span>
          </div>
        </div>

        {/*
          * useSearchParams ใน SideNav ต้องอยู่ใต้ Suspense เสมอ
          * และ Suspense ตรงนี้ยังกัน navCounts() ไม่ให้ถ่วงการเรนเดอร์ของตัวหน้าด้วย
          * เมนูขึ้นก่อนโดยยังไม่มีตัวเลข แล้วตัวเลขค่อยตามมาเมื่อ query เสร็จ
          */}
        <Suspense fallback={<SideNav groups={groupsWithoutCounts(visible)} />}>
          <NavWithCounts visible={visible} />
        </Suspense>

        <div className="sidebar-user">
          <span>{user.displayName}</span>
          <small>{user.role}</small>
          <form action={signOut}>
            <button className="button tiny" type="submit">ออกจากระบบ</button>
          </form>
        </div>
      </aside>

      <main className="main">
        {/* useSearchParams ต้องอยู่ใต้ Suspense เสมอ */}
        <Suspense fallback={null}><ActionAlert /></Suspense>
        <DisclosureBehavior />
        {children}
      </main>
      {drawer}
      {/* เช็คสถานะ BL (หลอดขั้นงาน ไม่ใช้ AI) — ทุกคน · วางเหนือปุ่มผู้ช่วยเมื่อมีปุ่มนั้น */}
      <JobTracker stacked={homePageFor(user.role) === '/overview'} />
      {/* ผู้ช่วยถามข้อมูล — role เดียวกับหน้าภาพรวมงาน (API ตรวจสิทธิ์ซ้ำอีกชั้น) */}
      {/* ผู้ช่วย "ถาม KOLA" ซ่อนไว้ก่อน — เปิดกลับโดยตั้ง SHOW_ASSISTANT เป็น true */}
      {SHOW_ASSISTANT && homePageFor(user.role) === '/overview' ? <AssistantChat /> : null}
    </div>
  );
}
