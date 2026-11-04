'use client';

import {
  useEffect,
  useId,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import styles from './ui.module.css';

export function Dialog({
  open,
  title,
  description,
  onDismiss,
  fallbackFocus,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  onDismiss: () => void;
  fallbackFocus?: RefObject<HTMLElement | null>;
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
      className={styles.dialog}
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
      <h2 id={`${id}-title`} ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <p id={`${id}-description`}>{description}</p>
      {children}
    </dialog>
  );
}
