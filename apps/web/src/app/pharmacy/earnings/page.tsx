import { redirect } from 'next/navigation';
export default function PharmacyEarningsRedirect() {
  redirect('/pharmacy?tab=earnings');
}
