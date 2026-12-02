import assert from 'node:assert/strict';
import { roleAllows } from '../src/lib/auth';
import { ASSIGNABLE_ROLES, rolesForDepartment } from '../src/lib/org';
import { homePageFor } from '../src/lib/home-page';

/**
 * role รวม — ผู้ใช้คนเดียวใช้เมนูหลายฝ่ายได้
 *   EMPLOYEE      = PAINT · FAH · NAMKANG
 *   SHIPME_STAFF  = ANN · MAY (พนักงาน SHIPME ที่ทำได้ทั้งแลก DO และยอดชำระ)
 */
assert.ok(roleAllows('SHIPME_STAFF', ['ANN']), 'SHIPME_STAFF ผ่านด่าน ANN');
assert.ok(roleAllows('SHIPME_STAFF', ['MAY']), 'SHIPME_STAFF ผ่านด่าน MAY');
assert.ok(roleAllows('SHIPME_STAFF', ['MAY', 'ANN']));
for (const other of ['ADMIN', 'NAMKANG', 'PAINT', 'FAH', 'ACCOUNT', 'SALE']) {
  assert.equal(roleAllows('SHIPME_STAFF', [other]), false, `SHIPME_STAFF ต้องไม่ผ่านด่าน ${other}`);
}
assert.equal(roleAllows('ANN', ['MAY']), false, 'ANN เดี่ยว ๆ ยังไม่ผ่าน MAY');
assert.ok(roleAllows('EMPLOYEE', ['FAH']), 'EMPLOYEE เดิมยังใช้ได้');
assert.equal(roleAllows('EMPLOYEE', ['ANN']), false);
assert.ok(ASSIGNABLE_ROLES.includes('SHIPME_STAFF'));
assert.ok(rolesForDepartment('CARRIER_COORD').includes('SHIPME_STAFF'));
assert.equal(homePageFor('SHIPME_STAFF'), '/do-exchange');
// EMPLOYEE_SHIPME — พนักงานขาเข้าที่ช่วยงาน SHIPME ด้วย (เมนูของ EMPLOYEE + ANN + MAY)
for (const r of ['PAINT', 'FAH', 'NAMKANG', 'ANN', 'MAY']) assert.ok(roleAllows('EMPLOYEE_SHIPME', [r]), `EMPLOYEE_SHIPME ผ่านด่าน ${r}`);
for (const r of ['ADMIN', 'ACCOUNT', 'SALE', 'SALE_SUPERVISOR']) assert.equal(roleAllows('EMPLOYEE_SHIPME', [r]), false, `EMPLOYEE_SHIPME ต้องไม่ผ่านด่าน ${r}`);
assert.ok(rolesForDepartment('IMPORT').includes('EMPLOYEE_SHIPME'));
assert.equal(homePageFor('EMPLOYEE_SHIPME'), '/overview', 'หน้าแรกเหมือน EMPLOYEE');
console.log('role-composite: PASS');
