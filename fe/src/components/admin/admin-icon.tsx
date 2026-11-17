import { Button } from '../ui/controls';
import type { ComponentProps } from 'react';

const paths = {
  layers: 'm12 3 9 5-9 5-9-5z M3 12l9 5 9-5 M3 16l9 5 9-5',
  dashboard: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  reservations: 'M4 5h16v16H4z M8 3v4 M16 3v4 M4 10h16 m-11 5 2 2 4-4',
  calendar: 'M4 5h16v16H4z M8 3v4 M16 3v4 M4 10h16 M8 14h2 m4 0h2 M8 17h2',
  delivery:
    'M3 5h11v12H3z M14 9h4l3 4v4h-7 M7 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4 M18 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
  returns:
    'm12 3 8 4.5v6 M12 21l-8-4.5v-9L12 3 M4 7.5l8 4.5 8-4.5 M12 12v9 m5-3 3 3 3-3 M20 15v6',
  product: 'm12 3 8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9',
  inventory: 'M3 4h18v5H3z M5 9v11h14V9 M10 13h4',
  customers:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-4 M16 3a4 4 0 0 1 0 8',
  payments: 'M3 6h18v12H3z M3 10h18 M7 14h3',
  expenses: 'M20 9V5H5a2 2 0 0 0 0 4h16v11H5a2 2 0 0 1-2-2V7 M21 13h-5v3h5',
  reports: 'M4 13h3v7H4z M10 4h3v16h-3z M16 9h3v11h-3z',
  settings:
    'm9 4 1-2h4l1 2 2 1 2-.2 2 3-1 2v3l1 2-2 3-2-.2-2 1-1 2h-4l-1-2-2-1-2 .2-2-3 1-2v-3l-1-2 2-3 2 .2z M15 11.5a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
  users: 'm12 3 8 3v5c0 5-4 8-8 10-4-2-8-5-8-10V6z m-3 9 2 2 4-4',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0z m-2 5 5 5',
  filter: 'M4 7h4m4 0h8 M8 4v6 M4 17h9m4 0h3 M16 14v6',
  refresh: 'M20 7v5h-5 M4 17v-5h5 M20 12a8 8 0 0 0-14-5 M4 12a8 8 0 0 0 14 5',
  close: 'm6 6 12 12M18 6 6 18',
  plus: 'M12 5v14 M5 12h14',
} as const;

export function AdminIcon({
  name,
  className,
}: {
  name: keyof typeof paths;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className={className}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function AdminRefreshButton({
  label,
  pending = false,
  ...props
}: Pick<ComponentProps<typeof Button>, 'disabled' | 'onClick' | 'pending'> & {
  label: string;
}) {
  return (
    <Button
      {...props}
      pending={pending}
      pendingLabel={
        <AdminIcon name="refresh" className="motion-safe:animate-spin" />
      }
      variant="secondary"
      className="admin-compact-action admin-icon-action"
      aria-label={label}
      title={label}
    >
      <AdminIcon name="refresh" />
    </Button>
  );
}
