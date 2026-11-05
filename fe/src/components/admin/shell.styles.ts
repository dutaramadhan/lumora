// Complete literal Tailwind classes shared by this component family.
export default {
  header: `
    flex items-center justify-between gap-4 flex-wrap p-[1.25rem_clamp(1rem,_4vw,_2rem)] border-b
    [border-bottom-style:solid] border-b-border bg-surface
  `,
  identity: 'flex items-center gap-4',
  frame:
    'grid grid-cols-[15rem_minmax(0,_1fr)] min-h-[70vh] [@media(width<=55rem)]:block',
  sidebar: `
    p-4 border-r [border-right-style:solid] border-r-border bg-surface-soft [@media(width<=55rem)]:p-4
    [@media(width<=55rem)]:[border-right:0] [@media(width<=55rem)]:border-b
    [@media(width<=55rem)]:[border-bottom-style:solid] [@media(width<=55rem)]:border-b-border
  `,
  navigation: `
    sticky top-4 [&_ul]:list-none [&_ul]:m-0 [&_ul]:p-0 [&_a]:flex [&_a]:items-center [&_a]:min-h-[44px]
    [&_a]:p-[0.65rem_0.8rem] [&_a]:rounded-control [&_a]:no-underline
    [&_a[aria-current='page']]:text-surface [&_a[aria-current='page']]:bg-primary
    [&_a[aria-current='page']]:font-semibold [&_a:hover:not([aria-current='page'])]:bg-surface
    [&_a:hover:not([aria-current='page'])]:underline [@media(width<=55rem)]:hidden
    [@media(width<=55rem)]:static [@media(width<=55rem)]:mt-3
    [@media(width<=55rem)]:[&[data-open='true']]:block
  `,
  content: `
    min-w-0 p-[clamp(1.25rem,_4vw,_3rem)] [overflow-wrap:anywhere]
    [&_>_:not([data-breadcrumb])]:max-w-240
  `,
  breadcrumb: 'text-text-muted [font-size:0.9375rem] my-[0_1.5rem]',
  footer: 'p-[1.5rem_2rem] border-t [border-top-style:solid] border-t-border',
  toggle: `
    hidden [@media(width<=55rem)]:block [@media(width<=55rem)]:min-h-[44px] [@media(width<=55rem)]:w-full
    [@media(width<=55rem)]:[font-family:inherit] [@media(width<=55rem)]:[font-size:inherit]
    [@media(width<=55rem)]:font-semibold [@media(width<=55rem)]:text-start [@media(width<=55rem)]:p-3
    [@media(width<=55rem)]:bg-surface [@media(width<=55rem)]:text-primary [@media(width<=55rem)]:border
    [@media(width<=55rem)]:border-solid [@media(width<=55rem)]:border-control-border
    [@media(width<=55rem)]:rounded-control
  `,
  signIn: `
    max-w-120 [&_fieldset]:min-w-0 [&_fieldset]:p-0 [&_fieldset]:[border:0] [&_fieldset]:my-6
    [&_legend]:font-semibold
  `,
} as const;
