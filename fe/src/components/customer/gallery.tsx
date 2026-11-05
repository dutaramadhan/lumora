'use client';
import Image from 'next/image';
import { useState } from 'react';
import { Button } from '../ui/controls';
import { Dialog } from '../ui/dialog';
import type { PublicPhoto } from '../../lib/api/public-catalog';
import styles from './site.module.css';
export function Gallery({ photos }: { photos: PublicPhoto[] }) {
  const [index, setIndex] = useState(0),
    [open, setOpen] = useState(false),
    [failed, setFailed] = useState<string[]>([]);
  const selected = photos[index] ?? photos[0];
  const next = (delta: number) =>
    setIndex((i) => (i + delta + photos.length) % photos.length);
  if (!selected)
    return (
      <p>
        Foto produk belum tersedia. Galeri akan menampilkan foto asli yang telah
        disetujui.
      </p>
    );
  const image = (large = false) =>
    failed.includes(selected.url) ? (
      <span role="status">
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
        className={large ? styles.lightbox : styles.photo}
        onError={() =>
          setFailed((value) =>
            value.includes(selected.url) ? value : [...value, selected.url],
          )
        }
      />
    );
  return (
    <>
      <button
        type="button"
        className={styles.galleryButton}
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
        className={styles.thumbnails}
        role="group"
        aria-label="Pilih foto produk"
      >
        {photos.map((photo, i) => (
          <button
            type="button"
            key={photo.url}
            className={styles.thumb}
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
            <Image
              unoptimized
              src={photo.url}
              alt=""
              width={80}
              height={64}
              loading="lazy"
            />
          </button>
        ))}
      </div>
      <div className={styles.galleryNav}>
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
        <div className={styles.actions}>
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
