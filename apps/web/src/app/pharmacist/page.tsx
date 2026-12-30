import { redirect } from 'next/navigation';
export default function PharmacistRedirect() {
  redirect('/pharmacy?tab=prescriptions');
}
