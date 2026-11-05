// Complete literal Tailwind classes shared by this component family.
export default {
  panel: '[overflow-wrap:anywhere]',
  heading: 'flex gap-3 items-center flex-wrap my-4 justify-between',
  actions: 'flex gap-3 items-center flex-wrap my-4',
  list: `
    p-0 list-none [&_li]:flex [&_li]:justify-between [&_li]:items-center [&_li]:flex-wrap [&_li]:gap-4
    [&_li]:border-t [&_li]:[border-top-style:solid] [&_li]:border-t-[#d4c8bc] [&_li]:py-4
    [&_li_>_div]:min-w-0 [&_li_>_div]:[flex:1_1_14rem] [&_p]:m-[0.4rem_0]
  `,
  form: `
    mt-8 py-4 border-t-2 [border-top-style:solid] border-t-[#d4c8bc] [&_fieldset]:min-w-0
    [&_fieldset]:[border:0] [&_fieldset]:p-0 [&_legend]:py-3
  `,
  summary:
    'grid gap-2 my-6 [&_dt]:font-semibold [&_dd]:m-[0_0_0.5rem] [&_dd]:[overflow-wrap:anywhere]',
} as const;
