'use client';

import { useEffect } from 'react';

const dirtyForms = new Set<symbol>();
export function useDirty(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const ticket = Symbol();
    dirtyForms.add(ticket);
    const leave = (event: MouseEvent) => {
      if (
        dirtyForms.values().next().value !== ticket ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link =
        event.target instanceof Element ? event.target.closest('a') : null;
      if (
        !link ||
        link.target === '_blank' ||
        link.hasAttribute('download') ||
        link.href === window.location.href
      )
        return;
      const destination = new URL(link.href);
      if (
        destination.origin === window.location.origin &&
        destination.pathname === window.location.pathname &&
        destination.search === window.location.search &&
        destination.hash
      )
        return;
      if (
        !window.confirm(
          'Perubahan belum tersimpan. Tinggalkan halaman dan buang perubahan?',
        )
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    const before = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', before);
    document.addEventListener('click', leave, true);
    return () => {
      dirtyForms.delete(ticket);
      window.removeEventListener('beforeunload', before);
      document.removeEventListener('click', leave, true);
    };
  }, [dirty]);
}
