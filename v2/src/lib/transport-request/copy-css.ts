/** สไตล์หน้า /tr (เปิดโดยไม่ล็อกอิน ไม่ใช้ globals.css ของแอป) */
export const TR_CSS = `
body{background:#f4f6fb;color:#1c2333;margin:0}
.trc{max-width:1100px;margin:0 auto;padding:20px 16px 48px;font-size:14px}
.trc h1{font-size:20px;margin:0 0 4px}
.trc-sub{color:#5b6478;margin:0 0 16px}
.trc-block{background:#fff;border:1px solid #dfe3ec;border-radius:10px;padding:14px;margin:0 0 16px}
.trc-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}
.trc-bar h2{font-size:16px;margin:0 auto 0 0}
.trc-bar h2 span{font-weight:400;color:#5b6478;font-size:13px}
.trc-btn{border:1px solid #c7cddb;background:#fff;border-radius:8px;padding:8px 12px;font:inherit;cursor:pointer}
.trc-btn.primary{background:#2f3d6b;border-color:#2f3d6b;color:#fff;font-weight:600}
.trc-done{background:#e7f6ec;color:#1e6b3a;border-radius:8px;padding:8px 10px;margin:0 0 10px}
.trc-scroll{overflow-x:auto}
.trc-table{border-collapse:collapse;width:100%;min-width:720px}
.trc-table th{background:#2f3d6b;color:#fff;font-weight:600;padding:8px;border:1px solid #2f3d6b;white-space:nowrap}
.trc-table td{border:1px solid #dfe3ec;padding:6px 8px;text-align:center;white-space:nowrap}
.trc-table td.num{text-align:right}
.trc-note{color:#5b6478;font-size:13px}
.trc-list{margin:6px 0 0;padding-left:20px}
.trc-table tr.hot td{background:#fff6cc}
.trc-head{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:flex-start;justify-content:space-between}
.trc-days{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 16px}
.trc-days a{border:1px solid #c7cddb;background:#fff;border-radius:999px;padding:5px 12px;color:#1c2333;text-decoration:none;font-size:13px}
.trc-days a.today{border-color:#2f3d6b;font-weight:600}
.trc-day{scroll-margin-top:12px}
.trc-day>h2{font-size:18px;margin:24px 0 8px}
.trc-day>h2 span{font-weight:400;color:#5b6478;font-size:13px}
.trc-gone{background:#fdecec;border:1px solid #f3c4c4;color:#8a1f1f;border-radius:8px;padding:8px 10px;margin:0 0 16px}
.trc-legend{display:inline-block;width:12px;height:12px;background:#fff6cc;border:1px solid #e6d27a;vertical-align:-1px;margin-right:4px}
`;

/** สไตล์เพิ่มของหน้ากลางแพลนลากตู้ (/tr/plan/<key>) — ใช้ต่อจาก TR_CSS */
export const HUB_CSS = `
.trc.hub{max-width:none}
.hub-days{display:flex;flex-wrap:wrap;gap:8px;align-items:stretch;margin:0 0 12px}
.hub-day{border:1px solid #c7cddb;background:#fff;border-radius:10px;padding:8px 16px;font:inherit;cursor:pointer;color:#1c2333;text-align:left;min-width:128px}
.hub-day small{display:block;color:#5b6478;font-size:12px;margin-top:2px}
.hub-day[aria-pressed=true]{background:#2f3d6b;border-color:#2f3d6b;color:#fff}
.hub-day[aria-pressed=true] small{color:#d5dbf0}
.hub-day-more{display:inline-flex;align-items:center;gap:8px;border:1px solid #c7cddb;background:#fff;border-radius:10px;padding:6px 10px;color:#1c2333;font-weight:600}
.hub-day-more input{border:0;background:transparent;font:inherit;font-weight:400;color:#1c2333;padding:2px 0;min-height:28px}
.hub-manual{display:block;width:100%;box-sizing:border-box;border:1px solid #c7cddb;border-radius:8px;padding:8px;font:12px ui-monospace,SFMono-Regular,Menlo,monospace;margin:0 0 10px;white-space:pre}
.hub-tools{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;margin:0 0 12px}
.hub-seg{display:inline-flex;border:1px solid #c7cddb;border-radius:8px;overflow:hidden}
.hub-seg button{border:0;background:#fff;padding:8px 14px;font:inherit;cursor:pointer;color:#1c2333}
.hub-seg button[aria-pressed=true]{background:#2f3d6b;color:#fff;font-weight:600}
.hub-chip{border:1px solid #c7cddb;background:#fff;border-radius:999px;padding:6px 12px;font:inherit;font-size:13px;cursor:pointer;color:#1c2333}
.hub-chip[aria-pressed=true]{border-color:#2f3d6b;background:#eef1f9;font-weight:600}
.hub-search{border:1px solid #c7cddb;border-radius:8px;padding:8px 10px;font:inherit;flex:1 1 220px;max-width:340px;min-width:0}
.hub-actions{position:sticky;top:0;z-index:5;display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:#fff;border:1px solid #dfe3ec;border-radius:10px;padding:10px 12px;margin:0 0 12px;box-shadow:0 2px 8px rgba(28,35,51,.08)}
.trc-btn:disabled{opacity:.5;cursor:not-allowed}
.trc-btn.danger{border-color:#c0392b;color:#a32a1d}
.trc-btn.carry{border-color:#c2570c;color:#9a3f05}
.hub-result{border-radius:8px;padding:8px 10px;margin:0 0 12px;background:#e7f6ec;color:#1e6b3a}
.hub-result.warn{background:#fff4e0;color:#8a5a00}
.hub-note{background:#eef1f9;border:1px solid #cfd6ea;color:#2f3d6b;border-radius:8px;padding:8px 10px;margin:0 0 10px}
.hub-table{min-width:1240px;font-size:13px}
.hub-table th.hub-wrap{white-space:normal;min-width:92px;line-height:1.25}
.hub-table td.hub-left{text-align:left}
.hub-table .hub-bl{position:sticky;left:0;z-index:1}
.hub-table td.hub-bl{background:#fff;font-weight:600}
/* สีแถว: Waiting = เหลือง · Request Cancellation = แดง · ตกค้างจากวันก่อน = ส้ม · ตกค้างไปวันอื่น = เทา · Confirmed = ขาว (ทับพื้นขาวของคอลัมน์ BL / สถานะที่ตรึงไว้ด้วย) */
.hub-table tr.waiting td{background:#fff3c4}
.hub-table td.hub-notready,.hub-table tr.waiting td.hub-notready{background:#ffd43b;color:#4a3500;font-weight:600}
/* ชิปปิ้ง = คอลัมน์ท้าย ตรึงขวาสุด · สถานะตรึงถัดเข้ามา (กว้างเท่าคอลัมน์ชิปปิ้ง) */
.hub-table .hub-shipping{box-sizing:border-box;width:110px;min-width:110px;max-width:110px;white-space:normal;text-align:left}
.hub-table td.hub-shipping{background:#fff}
.hub-table tr.cancel td{background:#fde2e2}
.hub-table tr.carried td{background:#ffe8d1}
.hub-table tr.carried td.hub-notready{background:#ffd43b}
.hub-table tr.hub-out td{background:#eceef2;color:#5b6478}
.hub-table tr.hub-out td.hub-bl{font-weight:400}
.hub-table tr td.chg{background:#ffe1b3;box-shadow:inset 0 0 0 1px #f0b860}
.hub-table tr.hub-sub td{background:#f7f8fc;color:#3a4358}
.hub-table tr.cancel td{color:#7a3a33}
.hub-table tr.cancel td.hub-bl{text-decoration:line-through}
.hub-table .hub-pick{width:28px;padding:6px}
.hub-table .hub-pick input{width:16px;height:16px}
.hub-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.hub-toggle{border:1px solid #c7cddb;background:#fff;border-radius:6px;padding:3px 8px;font:inherit;cursor:pointer;white-space:nowrap;color:#1c2333}
.hub-table td.hub-status{text-align:left;white-space:normal;min-width:200px;background:#fff}
@media (min-width:900px){.hub-table .hub-status{position:sticky;right:110px;z-index:1;box-shadow:-6px 0 8px -6px rgba(28,35,51,.25)}.hub-table .hub-shipping{position:sticky;right:0;z-index:1}}
.hub-status small,.hub-move{display:block;color:#5b6478;margin-top:2px;font-size:12px}
.hub-status small.hub-pend{color:#8a5a00}
.hub-carry{display:block;margin-top:4px;color:#8a3a03;font-weight:600;font-size:12px}
.hub-undo{margin-top:4px;border:1px solid #c2570c;background:#fff;color:#9a3f05;border-radius:6px;padding:4px 8px;font:inherit;font-size:12px;cursor:pointer}
.hub-undo:disabled{opacity:.5;cursor:not-allowed}
.hub-legend{display:inline-block;width:12px;height:12px;border:1px solid #e6d27a;vertical-align:-1px;margin-right:4px;background:#fff3c4}
.hub-legend.cancel{background:#fde2e2;border-color:#e8a9a2}
.hub-badge{display:inline-block;border-radius:999px;padding:2px 10px;font-weight:600;font-size:12px;white-space:nowrap}
.hub-badge.waiting{background:#ffdf85;color:#5c4100}
.hub-badge.confirmed{background:#dff3e4;color:#1e6b3a}
.hub-badge.cancel_requested{background:#fde2e2;color:#a32a1d}
.hub-head-tools{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:flex-end}
.hub-push{display:inline-flex;flex-wrap:wrap;gap:8px;align-items:center}
.hub-push-note{color:#5b6478;font-size:13px;max-width:360px}
.hub-dialog{border:1px solid #dfe3ec;border-radius:12px;padding:18px;max-width:460px;width:calc(100% - 32px);color:#1c2333}
.hub-dialog::backdrop{background:rgba(28,35,51,.45)}
.hub-dialog label{display:block;font-size:13px;margin-top:10px}
.hub-dialog textarea{display:block;width:100%;box-sizing:border-box;border:1px solid #c7cddb;border-radius:8px;padding:8px;font:inherit;margin:6px 0 14px}
.hub-dialog input[type=date],.hub-why-text{display:block;width:100%;box-sizing:border-box;border:1px solid #c7cddb;border-radius:8px;padding:8px;font:inherit;margin:6px 0 4px}
.hub-why{border:0;padding:0;margin:12px 0 10px}
.hub-why legend{font-size:13px;padding:0}
.hub-dialog .hub-why label{display:flex;align-items:center;gap:8px;font-size:14px;margin:0;min-height:36px}
.hub-why-text{margin:0 0 14px}
.hub-dialog .row{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}
@media (max-width:640px){.trc.hub{padding:12px 8px 40px}.hub-table{font-size:12px}}
`;
