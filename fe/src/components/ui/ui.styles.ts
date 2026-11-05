// Complete literal Tailwind classes shared by this component family.
export default {
  button: `
    min-h-[44px] min-w-[44px] max-w-full p-[0.65rem_1rem] border border-solid rounded-control
    [font-family:inherit] [font-size:inherit] font-semibold leading-[1.5] [overflow-wrap:anywhere]
    cursor-pointer [transition:background-color_150ms_ease] [&:disabled]:text-text-muted
    [&:disabled]:bg-surface-soft [&:disabled]:border-control-border [&:disabled]:cursor-default
    [&:focus-visible]:[outline:3px_solid_var(--color-primary)] [&:focus-visible]:[outline-offset:3px]
    motion-reduce:[transition:none]
  `,
  primary:
    'border-transparent text-surface bg-primary [&:hover:not(:disabled)]:bg-primary-hover',
  secondary:
    'text-primary bg-surface border-control-border [&:hover:not(:disabled)]:bg-surface-soft',
  dangerButton: 'border-transparent text-surface bg-danger',
  control: `
    [&:focus-visible]:[outline:3px_solid_var(--color-primary)] [&:focus-visible]:[outline-offset:3px]
    w-full min-w-0 min-h-[44px] p-3 text-text bg-surface border border-solid border-control-border
    rounded-control [font-family:inherit] [font-size:inherit] leading-[1.5] [&:disabled]:text-text-muted
    [&:disabled]:bg-surface-soft [&[aria-invalid='true']]:border-2 [&[aria-invalid='true']]:border-solid
    [&[aria-invalid='true']]:border-danger
  `,
  checkbox: `
    [&_input:focus-visible]:[outline:3px_solid_var(--color-primary)]
    [&_input:focus-visible]:[outline-offset:3px] flex items-center gap-3 min-h-[44px] [&_input]:shrink-0
    [&_input]:w-5 [&_input]:h-5 [&_input]:[accent-color:var(--color-primary)]
  `,
  dialog: `
    [&_:focus-visible]:[outline:3px_solid_var(--color-primary)] [&_:focus-visible]:[outline-offset:3px]
    w-[min(32rem,_calc(100%_-_2rem))] max-h-[calc(100dvh_-_2rem)] p-[clamp(1rem,_4vw,_2rem)] border
    border-solid border-control-border border-t-4 [border-top-style:solid] border-t-accent rounded-card
    bg-surface text-text overflow-auto [overflow-wrap:anywhere]
    [box-shadow:0_12px_32px_rgb(53_36_28_/_15%)] [&_h2]:my-[0_1rem]
    [&::backdrop]:[background:rgb(42_37_34_/_55%)]
  `,
  field:
    'grid gap-2 min-w-0 my-5 [&_label]:font-semibold [&_label]:leading-[1.5]',
  hint: 'm-0 [font-size:0.9375rem] leading-[1.6] text-text-muted',
  fieldError: 'm-0 [font-size:0.9375rem] leading-[1.6] text-danger',
  badge: `
    inline-block border border-solid border-current rounded-[0.5rem] p-[0.2rem_0.6rem]
    [font-size:0.875rem] font-semibold leading-[1.5]
  `,
  neutral: 'text-text-muted bg-surface-soft',
  success: 'text-success [background:#edf6f0]',
  warning: 'text-warning [background:#fff5e5]',
  danger: 'text-danger [background:#fff0ed]',
  info: 'text-info [background:#edf4fa]',
  feedback: `
    my-4 p-4 border border-solid border-current border-s-4 rounded-control leading-[1.7]
    [overflow-wrap:anywhere]
  `,
} as const;
