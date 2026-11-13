import type { AdminRole } from './api/admin';
export const adminSections = [
  { href: '/admin', label: 'Dashboard', owner: false },
  { href: '/admin/products', label: 'Produk', owner: true },
  { href: '/admin/reservations', label: 'Reservasi', owner: false },
  { href: '/admin/calendar', label: 'Kalender', owner: false },
  { href: '/admin/inventory', label: 'Inventaris', owner: false },
  { href: '/admin/customers', label: 'Pelanggan', owner: false },
  { href: '/admin/payments', label: 'Pembayaran', owner: false },
  { href: '/admin/deliveries', label: 'Pengiriman', owner: false },
  { href: '/admin/returns', label: 'Pengembalian', owner: false },
  { href: '/admin/expenses', label: 'Pengeluaran', owner: false },
  { href: '/admin/reports', label: 'Laporan', owner: true },
  { href: '/admin/settings', label: 'Pengaturan', owner: true },
  { href: '/admin/settings/users', label: 'Akses pengguna', owner: true },
] as const;
export function adminSection(path: string) {
  if (
    /^\/admin\/(reservations|deliveries|returns|customers)\/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
      path,
    )
  )
    return adminSections.find(
      (section) => section.href === path.slice(0, path.lastIndexOf('/')),
    );
  return adminSections.find((section) => section.href === path);
}
export function canVisitAdmin(path: string, role: AdminRole) {
  const section = adminSection(path);
  return Boolean(section && (!section.owner || role === 'OWNER'));
}
