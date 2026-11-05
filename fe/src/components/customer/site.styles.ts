// Complete literal Tailwind classes shared by this component family.
export default {
  site: 'bg-background text-text min-h-[100vh] [overflow-wrap:anywhere]',
  header: 'border-b [border-bottom-style:solid] border-b-border bg-surface',
  bar: 'max-w-336 m-auto p-[1.1rem_clamp(1.25rem,_4vw,_3rem)] flex justify-between items-center gap-4',
  wordmark: '[font:2rem_var(--font-heading)] no-underline tracking-[0.02em]',
  desktop: `
    hidden items-center gap-[1.1rem] [font-size:0.9375rem] [&_a]:no-underline [&_a]:py-[0.7rem]
    [&_a:hover]:underline [&_a:hover]:underline-offset-[0.3rem] min-[64rem]:flex
  `,
  mobile: `
    [&_a]:no-underline [&_a]:py-[0.7rem] [&_a:hover]:underline [&_a:hover]:underline-offset-[0.3rem] grid
    gap-2
  `,
  cta: `
    inline-flex justify-center items-center min-h-[46px] rounded-control p-[0.75rem_1.2rem] font-semibold
    no-underline border border-solid border-primary [line-height:1.4] bg-primary text-surface
  `,
  secondary: `
    inline-flex justify-center items-center min-h-[46px] rounded-control p-[0.75rem_1.2rem] font-semibold
    no-underline border border-solid border-primary [line-height:1.4] [background:transparent]
    text-primary
  `,
  content: 'max-w-336 m-auto px-[clamp(1.25rem,_5vw,_4rem)]',
  hero: `
    grid gap-10 items-center py-[clamp(3rem,_8vw,_7rem)] [&_h1]:[font-size:clamp(2.5rem,_5.5vw,_5rem)]
    [&_h1]:max-w-[16ch] [&_h1]:my-[1rem_1.5rem]
    min-[48rem]:grid-cols-[minmax(0,_1.05fr)_minmax(0,_0.95fr)]
  `,
  eyebrow:
    'uppercase tracking-[0.16em] [font-size:0.75rem] font-semibold text-primary',
  lede: '[font-size:1.1rem] leading-[1.8] max-w-152 whitespace-pre-wrap',
  actions: 'flex flex-wrap gap-[0.85rem] my-6',
  photo:
    'rounded-card bg-surface-soft w-full aspect-[4/5] object-contain block h-auto',
  emptyPhoto: `
    rounded-card bg-surface-soft w-full aspect-[4/5] object-contain border border-solid border-border
    grid content-center justify-items-center p-8 text-center text-text-muted
    [&_span]:[font:clamp(2.5rem,_8vw,_5rem)_var(--font-heading)] [&_span]:tracking-[0.1em]
    [&_span]:text-primary
  `,
  section: `
    py-[clamp(2.5rem,_6vw,_4.5rem)] border-t [border-top-style:solid] border-t-border scroll-mt-4
    [&_h2]:[font-size:clamp(1.75rem,_3.5vw,_2.7rem)] [&_h2]:font-medium [&_h2]:my-[0_1.3rem]
    [&_h3]:[font-size:1.25rem]
  `,
  grid: 'grid gap-5 min-[48rem]:grid-cols-[repeat(2,_minmax(0,_1fr))]',
  card: `
    bg-surface border border-solid border-border rounded-card p-[clamp(1.25rem,_3vw,_2rem)] min-w-0
    [&_p]:mb-0
  `,
  label: 'text-text-muted [font-size:0.9375rem]',
  price: 'font-heading [font-size:1.6rem]',
  specs:
    'm-0 grid gap-4 [&_dt]:font-semibold [&_dd]:m-[0.35rem_0_0] [&_dd]:whitespace-pre-wrap',
  steps: `
    [counter-reset:step] list-none p-0 grid gap-4 [&_li]:[counter-increment:step] [&_li]:flex
    [&_li]:items-baseline [&_li]:gap-4 [&_li]:py-4 [&_li]:border-b [&_li]:[border-bottom-style:solid]
    [&_li]:border-b-border [&_li]:leading-[1.7] [&_li::before]:[content:'0'_counter(step)]
    [&_li::before]:[font:1.5rem_var(--font-heading)] [&_li::before]:text-primary
    min-[48rem]:grid-cols-[repeat(2,_minmax(0,_1fr))]
  `,
  galleryButton: `
    block w-full p-0 [border:0] bg-surface-soft cursor-zoom-in rounded-card [&_img]:block [&_img]:w-full
    [&_img]:h-auto [&_img]:max-h-136 [&_img]:object-contain [&_>_span]:block [&_>_span]:p-8
    [&_>_span]:[font:1rem/1.7_var(--font-body)] [&_>_span]:text-text [&_>_span]:text-left
  `,
  thumbnails: 'flex gap-[0.65rem] overflow-x-auto p-[0.6rem_3px]',
  thumb: `
    [flex:0_0_5rem] p-[3px] min-h-[54px] border-2 border-solid border-transparent rounded-control
    bg-surface-soft cursor-pointer [&[aria-pressed='true']]:border-primary [&_img]:w-full [&_img]:h-16
    [&_img]:object-contain [&_img]:block
  `,
  galleryNav: 'flex flex-wrap gap-3 items-center justify-between mt-4',
  lightbox: 'block w-full h-auto max-h-[60vh] object-contain',
  faq: `
    border-b [border-bottom-style:solid] border-b-border py-4 [&_summary]:font-semibold
    [&_summary]:cursor-pointer [&_summary]:min-h-[44px] [&_summary]:leading-[1.6]
  `,
  policy: 'whitespace-pre-wrap leading-[1.8]',
  footer: `
    bg-surface-soft border-t [border-top-style:solid] border-t-border mt-12 [&_>_div]:items-start
    [&_>_div]:flex-wrap [&_>_div]:py-8 [&_nav]:flex [&_nav]:flex-wrap [&_nav]:gap-5 [&_a]:py-3
    [&_a]:min-h-[44px]
  `,
  menu: 'min-[64rem]:hidden',
} as const;
