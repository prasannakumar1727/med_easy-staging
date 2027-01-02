import Link from 'next/link';
import type { Metadata } from 'next';
import { Card, Notice, PageHeading } from '@/components/ui';

export const metadata: Metadata = {
  title: 'Privacy information | Med Easy',
};

export default function PrivacyPage() {
  return (
    <div className="space-y-5">
      <PageHeading
        title="Privacy information"
        description="A development-only draft describing this pre-launch application."
      />
      <Notice>
        This is not a complete or legally approved privacy notice. Do not rely on it for real
        personal or medical information. Med Easy is not approved for live medicine sales.
      </Notice>

      <Card className="space-y-3">
        <h2 className="font-semibold text-slate-900">Use synthetic information only</h2>
        <p className="text-sm text-slate-700">
          This application is being tested with synthetic data. Do not register with real contact
          details or submit real addresses, orders, prescriptions, or other medical information.
        </p>
      </Card>

      <Card className="space-y-3">
        <h2 className="font-semibold text-slate-900">Information handled by this build</h2>
        <p className="text-sm text-slate-700">
          Depending on the features used, the application may process account details you enter
          (such as your name, email address, and optional phone number), authentication and security
          metadata, delivery addresses, order details, and prescription documents and review
          records. Passwords are stored as password hashes, not as the submitted password.
        </p>
        <p className="text-sm text-slate-700">
          This summary is not exhaustive. Retention periods, the responsible business/contact,
          grievance handling, and processes for exercising privacy rights are still being defined
          and require qualified legal review.
        </p>
      </Card>

      <Card className="space-y-3">
        <h2 className="font-semibold text-slate-900">Registration acknowledgement</h2>
        <p className="text-sm text-slate-700">
          During registration, this development build records an acknowledgement of privacy notice
          version <code className="rounded bg-slate-100 px-1">draft-1</code>. This acknowledgement
          does not mean the draft has been legally approved or that the service is ready for
          production.
        </p>
        <p className="text-sm text-slate-700">
          Data protection compliance is not claimed. A final notice and consent process must be
          reviewed and approved before any real-data launch.
        </p>
      </Card>

      <Card className="space-y-3">
        <h2 className="font-semibold text-slate-900">Location and Google sign-in</h2>
        <p className="text-sm text-slate-700">
          If you press “Use my current location”, your position is sent once, rounded to about 100
          metres, to our server and to OpenStreetMap to find a PIN code. The coordinates are not
          saved. Only the PIN code is remembered in this browser.
        </p>
        <p className="text-sm text-slate-700">
          If you choose Google sign-in, we receive your name, email address and Google account
          identifier. We do not receive your Google password.
        </p>
      </Card>

      <Link className="inline-block text-sm font-medium text-brand-700 underline" href="/register">
        Return to registration
      </Link>
    </div>
  );
}
