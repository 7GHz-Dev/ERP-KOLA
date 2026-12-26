import { IntakePopup } from '@/components/IntakePopup';
import { submitIntake } from '@/lib/actions/intake';
import { requireUserReady } from '@/lib/auth';
import { intakeSetup } from '@/lib/queries/intake-setup';

export const dynamic = 'force-dynamic';

/** Arrival notice upload — หน้าต่าง popup จากปุ่มบนหน้า Pending jobs ของ Import Officer */
export default async function AnUploadPopup() {
  await requireUserReady(['PAINT']);
  const { options, defaults, templates } = await intakeSetup();
  return <IntakePopup options={options} defaults={defaults} templates={templates} action={submitIntake} />;
}
