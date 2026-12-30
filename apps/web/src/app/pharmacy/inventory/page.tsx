import { redirect } from 'next/navigation';
export default function PharmacyInventoryRedirect() {
  redirect('/pharmacy?tab=inventory');
}
