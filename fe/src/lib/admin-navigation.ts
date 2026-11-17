import type { AdminRole } from './api/admin';
export const adminGroups = [
  {
    label: 'Ringkasan',
    sections: [
      { href: '/admin', label: 'Dashboard', owner: false, icon: 'dashboard' },
    ],
  },
  {
    label: 'Operasional',
    sections: [
      {
        href: '/admin/reservations',
        label: 'Reservasi',
        owner: false,
        icon: 'reservations',
      },
      {
        href: '/admin/calendar',
        label: 'Kalender',
        owner: false,
        icon: 'calendar',
      },
      {
        href: '/admin/deliveries',
        label: 'Pengiriman',
        owner: false,
        icon: 'delivery',
      },
      {
        href: '/admin/returns',
        label: 'Pengembalian',
        owner: false,
        icon: 'returns',
      },
    ],
  },
  {
    label: 'Manajemen',
    sections: [
      {
        href: '/admin/products',
        label: 'Paket Sewa',
        owner: true,
        icon: 'product',
      },
      {
        href: '/admin/content',
        label: 'Konten Website',
        owner: true,
        icon: 'layers',
      },
      {
        href: '/admin/inventory',
        label: 'Inventaris',
        owner: false,
        icon: 'inventory',
      },
      {
        href: '/admin/customers',
        label: 'Pelanggan',
        owner: false,
        icon: 'customers',
      },
    ],
  },
  {
    label: 'Keuangan',
    sections: [
      {
        href: '/admin/payments',
        label: 'Pembayaran',
        owner: false,
        icon: 'payments',
      },
      {
        href: '/admin/expenses',
        label: 'Pengeluaran',
        owner: false,
        icon: 'expenses',
      },
      {
        href: '/admin/reports',
        label: 'Laporan',
        owner: true,
        icon: 'reports',
      },
    ],
  },
  {
    label: 'Sistem',
    sections: [
      {
        href: '/admin/settings',
        label: 'Pengaturan',
        owner: true,
        icon: 'settings',
      },
      {
        href: '/admin/settings/users',
        label: 'Akses pengguna',
        owner: true,
        icon: 'users',
      },
    ],
  },
] as const;
export const adminSections = adminGroups.map(({ sections }) => sections).flat();
export function adminSection(path: string) {
  if (
    /^\/admin\/(reservations|deliveries|returns|customers)\/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
      path,
    )
  ) {
    return adminSections.find(
      (section) => section.href === path.slice(0, path.lastIndexOf('/')),
    );
  }
  return adminSections.find((section) => section.href === path);
}
export function canVisitAdmin(path: string, role: AdminRole) {
  const section = adminSection(path);
  return Boolean(section && (!section.owner || role === 'OWNER'));
}
