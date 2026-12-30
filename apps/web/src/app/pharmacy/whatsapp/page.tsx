import { redirect } from 'next/navigation';
export default function PharmacyWhatsappRedirect() {
  redirect('/pharmacy?tab=whatsapp');
}
