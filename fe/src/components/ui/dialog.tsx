'use client';

import {
  useEffect,
  useId,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';

export function Dialog({
  open,
  title,
  description,
  onDismiss,
  fallbackFocus,
  drawer = false,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  onDismiss: () => void;
  fallbackFocus?: RefObject<HTMLElement | null>;
  drawer?: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      opener.current =
        element.ownerDocument.activeElement instanceof HTMLElement
          ? element.ownerDocument.activeElement
          : null;
      element.showModal();
      heading.current?.focus();
    } else if (!open && element.open) {
      element.close();
      const target = opener.current;
      if (target?.isConnected && !target.matches(':disabled')) target.focus();
      else fallbackFocus?.current?.focus();
    }
  }, [open, fallbackFocus]);
  useEffect(
    () => () => {
      dialog.current?.close();
    },
    [],
  );
  return (
    <dialog
      ref={dialog}
      className={
        drawer
          ? 'admin-drawer'
          : '[&_:focus-visible]:[outline:3px_solid_var(--color-primary)] [&_:focus-visible]:[outline-offset:3px] w-[min(32rem,_calc(100%_-_2rem))] max-h-[calc(100dvh_-_2rem)] p-[clamp(1rem,_4vw,_2rem)] border border-solid border-control-border border-t-4 [border-top-style:solid] border-t-accent rounded-card bg-surface text-text overflow-auto wrap-anywhere [box-shadow:0_12px_32px_rgb(53_36_28_/_15%)] backdrop:[background:rgb(42_37_34_/_55%)]'
      }
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const targets = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            'button,a[href],input,select,textarea,[tabindex]',
          ),
        ).filter(
          (target) =>
            target.tabIndex >= 0 &&
            !target.matches(':disabled') &&
            target.getClientRects().length > 0,
        );
        const first = targets[0];
        const last = targets.at(-1);
        if (!first || !last) {
          event.preventDefault();
          heading.current?.focus();
          return;
        }
        const active = event.currentTarget.ownerDocument.activeElement;
        if (
          event.shiftKey &&
          (active === first || active === heading.current)
        ) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
      }}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      onClose={() => {
        if (open) onDismiss();
      }}
    >
      <h2 className="mt-0 mb-4" id={`${id}-title`} ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <p id={`${id}-description`}>{description}</p>
      {children}
    </dialog>
  );
}
