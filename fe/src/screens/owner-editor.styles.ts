// Complete literal Tailwind classes shared by this component family.
export default {
  panel: `
    max-w-256 [overflow-wrap:anywhere] [&_fieldset]:min-w-0 [&_fieldset]:border [&_fieldset]:border-solid
    [&_fieldset]:border-control-border [&_fieldset]:p-4 [&_fieldset]:my-4 [&_fieldset]:rounded-card
    [&_legend]:font-semibold [&_legend]:px-[0.4rem]
    [&_input[type='file']:focus-visible]:[outline:3px_solid_var(--color-primary)]
    [&_input[type='file']:focus-visible]:[outline-offset:3px] [&_input[type='file']]:max-w-full
    [&_input[type='file']]:min-h-[44px] [&_input[type='file']]:[font-family:inherit]
    ]]:[font-size:inherit]
  `,
  actions: 'flex flex-wrap gap-3 my-4',
  rows: 'grid grid-cols-[repeat(auto-fit,_minmax(min(100%,_14rem),_1fr))] gap-4 items-end',
  text: `
    grid gap-2 my-5 font-semibold [&_textarea]:w-full [&_textarea]:min-h-32 [&_textarea]:p-3
    [&_textarea]:bg-surface [&_textarea]:text-text [&_textarea]:border [&_textarea]:border-solid
    [&_textarea]:border-control-border [&_textarea]:rounded-control [&_textarea]:[font-family:inherit]
    [&_textarea]:[font-size:inherit] [&_textarea]:font-normal [&_textarea]:resize-y
    [&_textarea:focus-visible]:[outline:3px_solid_var(--color-primary)]
    [&_textarea:focus-visible]:[outline-offset:3px]
  `,
  image: 'block w-[min(100%,_20rem)] h-auto max-h-80 object-contain',
  preview: 'whitespace-pre-wrap',
} as const;
