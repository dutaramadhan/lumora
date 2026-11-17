'use client';
import Image from 'next/image';
import { useState } from 'react';
import { Button } from '../ui/controls';
import { Dialog } from '../ui/dialog';
import type { PublicPhoto } from '../../lib/api/public-catalog';
export function Gallery({
  photos,
  cover,
}: {
  photos: PublicPhoto[];
  cover?: string;
}) {
  const [index, setIndex] = useState(() =>
      Math.max(
        0,
        photos.findIndex(({ url }) => url === cover),
      ),
    ),
    [open, setOpen] = useState(false),
    [failed, setFailed] = useState<string[]>([]);
  const selected = photos[index] ?? photos[0];
  const next = (delta: number) =>
    setIndex((i) => (i + delta + photos.length) % photos.length);
  function markFailed(url: string) {
    setFailed((value) => (value.includes(url) ? value : [...value, url]));
  }
  if (!selected)
    return (
      <p>
        Foto produk belum tersedia. Galeri akan menampilkan foto asli yang telah
        disetujui.
      </p>
    );
  const image = (large = false) =>
    failed.includes(selected.url) ? (
      <span
        role="status"
        className={
          large
            ? undefined
            : 'block p-8 [font:1rem/1.7_var(--font-body)] text-text text-left'
        }
      >
        Foto belum dapat dimuat. Pilih foto lain atau muat ulang informasi
        produk.
      </span>
    ) : (
      <Image
        unoptimized
        src={selected.url}
        alt={selected.alt}
        width={selected.width}
        height={selected.height}
        className={
          large
            ? 'block w-full h-auto max-h-[60vh] object-contain'
            : 'rounded-card bg-surface-soft w-full aspect-[4/5] object-contain block h-auto max-h-136'
        }
        onError={() => markFailed(selected.url)}
      />
    );
  return (
    <>
      <button
        type="button"
        className="block w-full p-0 border-0 bg-surface-soft cursor-zoom-in rounded-card"
        aria-label={`Perbesar foto: ${selected.alt}`}
        onClick={() => setOpen(true)}
      >
        {image()}
      </button>
      {failed.includes(selected.url) && (
        <Button variant="secondary" onClick={() => setFailed([])}>
          Coba muat foto lagi
        </Button>
      )}
      <div
        className="flex gap-[0.65rem] overflow-x-auto p-[0.6rem_3px]"
        role="group"
        aria-label="Pilih foto produk"
      >
        {photos.map((photo, i) => (
          <button
            type="button"
            key={photo.url}
            className="flex-[0_0_5rem] p-[3px] min-h-[54px] border-2 border-solid border-transparent rounded-control bg-surface-soft cursor-pointer aria-pressed:border-primary"
            aria-label={`Foto ${i + 1}: ${photo.alt}`}
            aria-pressed={index === i}
            onClick={() => setIndex(i)}
            onKeyDown={(event) => {
              if (
                !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)
              )
                return;
              event.preventDefault();
              const target =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? photos.length - 1
                    : (i +
                        (event.key === 'ArrowRight' ? 1 : -1) +
                        photos.length) %
                      photos.length;
              setIndex(target);
              const buttons =
                event.currentTarget.parentElement?.querySelectorAll('button');
              buttons?.[target]?.focus();
            }}
          >
            {failed.includes(photo.url) ? (
              <span aria-hidden="true" className="grid h-16 place-items-center">
                —
              </span>
            ) : (
              <Image
                unoptimized
                src={photo.url}
                alt=""
                width={80}
                height={64}
                loading="lazy"
                className="w-full h-16 object-contain block"
                onError={() => markFailed(photo.url)}
              />
            )}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-3 items-center justify-between mt-4">
        <Button
          variant="secondary"
          disabled={photos.length < 2}
          onClick={() => next(-1)}
        >
          Foto sebelumnya
        </Button>
        <span role="status">
          Foto {index + 1} dari {photos.length}
        </span>
        <Button
          variant="secondary"
          disabled={photos.length < 2}
          onClick={() => next(1)}
        >
          Foto berikutnya
        </Button>
      </div>
      <Dialog
        open={open}
        title="Galeri produk Lumora"
        description={selected.alt}
        onDismiss={() => setOpen(false)}
      >
        {image(true)}
        <div className="flex flex-wrap gap-[0.85rem] my-6">
          {failed.includes(selected.url) && (
            <Button variant="secondary" onClick={() => setFailed([])}>
              Muat ulang foto
            </Button>
          )}
          <Button
            variant="secondary"
            disabled={photos.length < 2}
            onClick={() => next(-1)}
          >
            Sebelumnya
          </Button>
          <Button
            variant="secondary"
            disabled={photos.length < 2}
            onClick={() => next(1)}
          >
            Berikutnya
          </Button>
          <Button onClick={() => setOpen(false)}>Tutup foto</Button>
        </div>
      </Dialog>
    </>
  );
}
