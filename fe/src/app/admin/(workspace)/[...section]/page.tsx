import { notFound } from 'next/navigation';
import { adminSection, adminSections } from '../../../../lib/admin-navigation';
import { Feedback } from '../../../../components/ui/controls';
import { OwnerEditor } from '../../../../screens/owner-editor';
import { WebsiteContentEditor } from '../../../../screens/website-content-editor';
type Props = { params: Promise<{ section: string[] }> };
export function generateStaticParams() {
  return adminSections
    .filter(
      (section) =>
        ![
          '/admin',
          '/admin/settings/users',
          '/admin/payments',
          '/admin/reservations',
          '/admin/calendar',
          '/admin/inventory',
          '/admin/deliveries',
          '/admin/returns',
          '/admin/expenses',
          '/admin/reports',
          '/admin/customers',
        ].includes(section.href),
    )
    .map((section) => ({
      section: section.href.slice('/admin/'.length).split('/'),
    }));
}
export async function generateMetadata({ params }: Props) {
  return {
    title:
      adminSection('/admin/' + (await params).section.join('/'))?.label ??
      'Halaman tidak ditemukan',
  };
}
export default async function AdminSectionPage({ params }: Props) {
  const section = adminSection('/admin/' + (await params).section.join('/'));
  if (!section) notFound();
  if (section.href === '/admin/products')
    return <OwnerEditor section="product" />;
  if (section.href === '/admin/content') return <WebsiteContentEditor />;
  if (section.href === '/admin/settings')
    return <OwnerEditor section="settings" />;
  return (
    <>
      <h1>{section.label}</h1>
      <Feedback kind="empty">
        Bagian {section.label.toLowerCase()} belum tersedia. Pilih bagian lain
        melalui navigasi administrasi.
      </Feedback>
    </>
  );
}
