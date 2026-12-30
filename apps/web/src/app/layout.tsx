import type { Metadata } from 'next';
import { headers } from 'next/headers';
import './globals.css';
import { Shell } from '@/components/Shell';

export const metadata: Metadata = {
  title: 'Med Easy — Clinical Commerce & Pharmacy Operations',
  description:
    'Multi-pharmacy medicine marketplace for Tamil Nadu — compare licensed pharmacies, verify prescriptions, and track orders.',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Dynamic rendering lets Next.js extract the CSP nonce forwarded by middleware.
  await headers();
  return (
    <html lang="en">
      <body className="bg-background font-body text-ink antialiased">
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
