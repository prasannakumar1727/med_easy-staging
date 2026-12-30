import { redirect } from 'next/navigation';
export default function PharmacyProfileRedirect() {
  redirect('/pharmacy?tab=profile');
}
