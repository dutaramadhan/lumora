import Link from 'next/link';
import type { ComponentProps } from 'react';

const variants = {
  primary: 'bg-primary text-surface',
  secondary: 'bg-transparent text-primary',
} as const;

// Customer CTAs share one link treatment across navigation and page content.
export function ActionLink({
  variant = 'primary',
  ...props
}: Omit<ComponentProps<typeof Link>, 'className'> & {
  variant?: keyof typeof variants;
}) {
  return (
    <Link
      {...props}
      className={`inline-flex justify-center items-center min-h-[46px] rounded-control px-[1.2rem] py-3 font-semibold no-underline border border-solid border-primary leading-[1.4] ${variants[variant]}`}
    />
  );
}
