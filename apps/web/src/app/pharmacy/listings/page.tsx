import { redirect } from 'next/navigation';
export default function PharmacyListingsRedirect() {
  redirect('/pharmacy?tab=listings');
}
