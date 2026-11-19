'use client';

import Image from 'next/image';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Button, Feedback, TextField } from '../components/ui/controls';
import { useDirty } from '../components/admin/use-dirty';
import { AdminApiError, createAdminTransport, record } from '../lib/api/admin';
import {
  createCatalogAdminClient,
  editorError,
} from '../lib/api/catalog-admin';

type Entry = { id: string; alt: string; visible: boolean };
type Area = 'PACKAGE' | 'HERO' | 'GALLERY';
type Placement = Entry & { area: Area; is_cover: boolean };
type Asset = { id: string; alt: string | null };
type State = {
  version: number;
  rows: Placement[];
  available: Asset[];
  hero_title: string;
  hero_subtitle: string;
  hero_cta: string;
};

const request = createAdminTransport();
const catalog = createCatalogAdminClient();
const accept = 'image/jpeg,image/png,image/webp';

function decode(value: unknown): State {
  const data = record(value);
  if (
    !Number.isSafeInteger(data.version) ||
    !Array.isArray(data.rows) ||
    !Array.isArray(data.available) ||
    typeof data.hero_title !== 'string' ||
    typeof data.hero_subtitle !== 'string' ||
    typeof data.hero_cta !== 'string'
  )
    throw new TypeError('Invalid media placement response');
  function asset(value: unknown): Asset {
    const item = record(value);
    if (
      typeof item.id !== 'string' ||
      !/^[a-f0-9-]{36}$/i.test(item.id) ||
      (item.alt !== null && typeof item.alt !== 'string')
    )
      throw new TypeError('Invalid media');
    return { id: item.id, alt: item.alt };
  }
  const rows = data.rows.map((value: unknown): Placement => {
    const item = record(value);
    const { id, alt } = asset(item);
    if (
      !alt ||
      typeof item.visible !== 'boolean' ||
      typeof item.is_cover !== 'boolean' ||
      (item.area !== 'PACKAGE' &&
        item.area !== 'HERO' &&
        item.area !== 'GALLERY')
    )
      throw new TypeError('Invalid placement');
    return {
      id,
      alt,
      area: item.area,
      visible: item.visible,
      is_cover: item.is_cover,
    };
  });
  return {
    version: Number(data.version),
    rows,
    available: data.available.map(asset),
    hero_title: data.hero_title,
    hero_subtitle: data.hero_subtitle,
    hero_cta: data.hero_cta,
  };
}

function preview(id: string) {
  return `/api/admin/media/${id}/preview`;
}

export function VisualMediaEditor({
  csrf,
  packageId,
  disabled = false,
  onDirty,
  onBusy,
}: {
  csrf: string;
  packageId?: string;
  disabled?: boolean;
  onDirty?: (dirty: boolean) => void;
  onBusy?: (busy: boolean) => void;
}) {
  const path: `/api/admin/${string}` = packageId
    ? `/api/admin/media/placements/${packageId}`
    : '/api/admin/media/placements';
  const [saved, setSaved] = useState<State | null>(null);
  const [draft, setDraft] = useState<State | null>(null);
  const [revision, reload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState(false);
  const [libraryArea, setLibraryArea] = useState<Area | null>(null);
  const operation = useRef(false);
  const dragging = useRef<{ area: Area; from: number } | null>(null);
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(saved);
  useDirty(dirty || busy);
  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);
  useEffect(() => {
    onBusy?.(busy);
  }, [busy, onBusy]);
  useEffect(() => {
    const abort = new AbortController();
    void request(path, { signal: abort.signal })
      .then(({ data }) => {
        if (abort.signal.aborted) return;
        const state = decode(data);
        setSaved(state);
        setDraft(state);
      })
      .catch((cause: unknown) => {
        if (!abort.signal.aborted) setError(editorError(cause));
      });
    return () => abort.abort();
  }, [path, revision]);

  function setArea(area: Area, items: Placement[]) {
    setDraft((value) =>
      value
        ? {
            ...value,
            rows: [...value.rows.filter((row) => row.area !== area), ...items],
          }
        : value,
    );
  }

  function move(area: Area, items: Placement[], from: number, to: number) {
    if (from === to || !items[from] || !items[to]) return;
    const next = [...items];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    setArea(area, next);
  }

  async function upload(
    event: ChangeEvent<HTMLInputElement>,
    area: Area,
    items: Placement[],
    replace?: number,
  ) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length || operation.current || disabled || conflict) return;
    const available =
      area === 'HERO' || replace !== undefined
        ? 1
        : (area === 'PACKAGE' ? 24 : 100) - items.length;
    if (files.length > available) {
      setError(`Pilih maksimal ${Math.max(0, available)} foto.`);
      return;
    }
    operation.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const added: Placement[] = [];
    try {
      for (const file of files) {
        const photo = await catalog.upload(file, csrf);
        const previous = replace === undefined ? undefined : items[replace];
        added.push({
          id: photo.id,
          area,
          visible: previous?.visible ?? true,
          is_cover:
            previous?.is_cover ??
            (area === 'PACKAGE' && items.length === 0 && added.length === 0),
          alt:
            previous?.alt ??
            (file.name
              .replace(/\.[^.]+$/, '')
              .trim()
              .slice(0, 300) ||
              'Foto Lumora'),
        });
      }
    } catch (cause) {
      setError(
        added.length
          ? `${added.length} foto siap disimpan. Unggahan berikutnya gagal.`
          : editorError(cause),
      );
    } finally {
      if (added.length) {
        if (area === 'HERO') setArea(area, added);
        else if (replace !== undefined)
          setArea(
            area,
            items.map((item, index) => (index === replace ? added[0]! : item)),
          );
        else setArea(area, [...items, ...added]);
      }
      operation.current = false;
      setBusy(false);
    }
  }

  async function save(state: State) {
    if (
      operation.current ||
      disabled ||
      conflict ||
      state.rows.some(({ alt }) => !alt.trim())
    )
      return;
    operation.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const items = (area: Area): Entry[] =>
      state.rows
        .filter((row) => row.area === area)
        .map(({ id, alt, visible }) => ({ id, alt: alt.trim(), visible }));
    const body = packageId
      ? {
          version: state.version,
          images: items('PACKAGE'),
          cover: state.rows.find(({ is_cover }) => is_cover)?.id ?? null,
        }
      : {
          version: state.version,
          hero: items('HERO'),
          gallery: items('GALLERY'),
          hero_title: state.hero_title,
          hero_subtitle: state.hero_subtitle,
          hero_cta: state.hero_cta,
        };
    try {
      const result = decode(
        (await request(path, { method: 'PATCH', csrf, body })).data,
      );
      setSaved(result);
      setDraft(result);
      setNotice('Perubahan tersimpan.');
    } catch (cause) {
      setError(editorError(cause));
      if (cause instanceof AdminApiError && cause.status === 409)
        setConflict(true);
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  function areaEditor(area: Area, title: string, state: State) {
    const items = state.rows.filter((row) => row.area === area);
    const library = new Map<string, Asset>(
      state.available.map((asset) => [asset.id, asset]),
    );
    for (const row of state.rows)
      library.set(row.id, { id: row.id, alt: row.alt });
    const choices = [...library.values()].filter(
      ({ id }) => !items.some((row) => row.id === id),
    );
    const editable = !disabled && !busy && !conflict;
    const full =
      area !== 'HERO' && items.length >= (area === 'PACKAGE' ? 24 : 100);
    return (
      <section
        className="rounded-card border border-border bg-surface p-4"
        aria-label={title}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="m-0 text-base">{title}</h3>
          {choices.length > 0 && (
            <Button
              variant="secondary"
              className="admin-compact-action"
              aria-expanded={libraryArea === area}
              disabled={!editable}
              onClick={() => setLibraryArea(libraryArea === area ? null : area)}
            >
              Pilih foto tersimpan
            </Button>
          )}
        </div>
        <label className="mt-3 inline-flex min-h-10 cursor-pointer items-center rounded-control border border-control-border px-3 text-sm font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-disabled:cursor-default has-disabled:opacity-60">
          {area === 'HERO'
            ? 'Unggah foto hero'
            : area === 'GALLERY'
              ? 'Unggah foto galeri'
              : 'Unggah foto paket'}
          <input
            className="sr-only"
            type="file"
            accept={accept}
            multiple={area !== 'HERO'}
            disabled={!editable || full}
            onChange={(event) => void upload(event, area, items)}
          />
        </label>
        {libraryArea === area && (
          <div className="mt-3 grid max-h-64 grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2 overflow-auto rounded-control bg-surface-soft p-2">
            {choices.map((asset, index) => (
              <button
                key={asset.id}
                type="button"
                className="min-w-0 rounded-control border border-border bg-surface p-2 text-sm"
                disabled={!editable || full}
                onClick={() => {
                  const entry: Placement = {
                    id: asset.id,
                    area,
                    alt: asset.alt ?? 'Foto Lumora',
                    visible: true,
                    is_cover: area === 'PACKAGE' && items.length === 0,
                  };
                  setArea(area, area === 'HERO' ? [entry] : [...items, entry]);
                  setLibraryArea(null);
                }}
              >
                <Image
                  src={preview(asset.id)}
                  unoptimized
                  alt=""
                  width={160}
                  height={100}
                  className="aspect-[4/3] w-full rounded-control object-cover"
                />
                <span className="block truncate">
                  {asset.alt ?? `Foto ${index + 1}`}
                </span>
              </button>
            ))}
          </div>
        )}
        {items.length === 0 ? (
          <p className="mb-0 text-sm text-text-muted">Belum ada foto.</p>
        ) : (
          <ol className="mt-3 grid list-none gap-3 p-0 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((item, index) => (
              <li
                key={item.id}
                className="min-w-0 rounded-control border border-border p-2"
                onDragOver={(event) => {
                  if (dragging.current?.area === area) event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (editable && dragging.current?.area === area)
                    move(area, items, dragging.current.from, index);
                  dragging.current = null;
                }}
              >
                <Image
                  src={preview(item.id)}
                  alt={item.alt}
                  unoptimized
                  width={280}
                  height={180}
                  className="aspect-[4/3] w-full rounded-control object-cover"
                  draggable={editable && items.length > 1}
                  onDragStart={(event) => {
                    dragging.current = { area, from: index };
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', item.id);
                  }}
                  onDragEnd={() => {
                    dragging.current = null;
                  }}
                />
                <div className="[&>div]:my-2">
                  <TextField
                    label={`Teks alternatif foto ${index + 1}`}
                    maxLength={300}
                    value={item.alt}
                    disabled={!editable}
                    onChange={(event) =>
                      setArea(
                        area,
                        items.map((row) =>
                          row.id === item.id
                            ? { ...row, alt: event.target.value }
                            : row,
                        ),
                      )
                    }
                  />
                </div>
                {area === 'PACKAGE' &&
                  (item.is_cover ? (
                    <p className="my-1 text-sm font-semibold">Cover paket</p>
                  ) : (
                    <Button
                      variant="secondary"
                      className="admin-compact-action"
                      disabled={!editable}
                      onClick={() =>
                        setArea(
                          area,
                          items.map((row) => ({
                            ...row,
                            is_cover: row.id === item.id,
                          })),
                        )
                      }
                    >
                      Jadikan cover
                    </Button>
                  ))}
                {area === 'GALLERY' && (
                  <label className="my-2 flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={item.visible}
                      disabled={!editable}
                      onChange={(event) =>
                        setArea(
                          area,
                          items.map((row) =>
                            row.id === item.id
                              ? { ...row, visible: event.target.checked }
                              : row,
                          ),
                        )
                      }
                    />
                    Tampilkan di website
                  </label>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  {items.length > 1 && (
                    <>
                      <Button
                        variant="secondary"
                        className="admin-compact-action admin-icon-action"
                        aria-label={`Majukan foto ${index + 1}`}
                        disabled={!editable || index === 0}
                        onClick={() => move(area, items, index, index - 1)}
                      >
                        ↑
                      </Button>
                      <Button
                        variant="secondary"
                        className="admin-compact-action admin-icon-action"
                        aria-label={`Mundurkan foto ${index + 1}`}
                        disabled={!editable || index === items.length - 1}
                        onClick={() => move(area, items, index, index + 1)}
                      >
                        ↓
                      </Button>
                    </>
                  )}
                  <Button
                    variant="secondary"
                    className="admin-compact-action"
                    aria-label={`Hapus foto ${index + 1} dari ${title}`}
                    disabled={!editable}
                    onClick={() => {
                      const next = items.filter((row) => row.id !== item.id);
                      if (item.is_cover && next[0])
                        next[0] = { ...next[0], is_cover: true };
                      setArea(area, next);
                    }}
                  >
                    Hapus
                  </Button>
                </div>
                {area !== 'HERO' && (
                  <label className="mt-2 inline-flex min-h-9 cursor-pointer items-center rounded-full border border-control-border px-3 text-sm font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-disabled:cursor-default has-disabled:opacity-60">
                    Ganti
                    <input
                      className="sr-only"
                      aria-label={`Ganti foto ${index + 1}`}
                      type="file"
                      accept={accept}
                      disabled={!editable}
                      onChange={(event) =>
                        void upload(event, area, items, index)
                      }
                    />
                  </label>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    );
  }

  return (
    <div className="my-4 space-y-3">
      {error && <Feedback kind="error">{error}</Feedback>}
      {notice && <Feedback kind="notice">{notice}</Feedback>}
      {busy && <Feedback kind="loading">Memproses foto…</Feedback>}
      {!draft && !error && <Feedback kind="loading">Memuat gambar…</Feedback>}
      {((!draft && error) || conflict) && (
        <Button
          variant="secondary"
          onClick={() => {
            setConflict(false);
            setDraft(null);
            setError('');
            reload((current) => current + 1);
          }}
        >
          {conflict ? 'Buang perubahan dan muat ulang' : 'Muat ulang gambar'}
        </Button>
      )}
      {draft && (
        <>
          {packageId ? (
            areaEditor('PACKAGE', 'Foto paket', draft)
          ) : (
            <>
              {areaEditor('HERO', 'Hero beranda', draft)}
              <div className="grid gap-x-3 sm:grid-cols-3 [&>div]:my-1">
                {(
                  [
                    ['hero_title', 'Judul hero', 160],
                    ['hero_subtitle', 'Subjudul hero', 400],
                    ['hero_cta', 'Teks tombol hero', 60],
                  ] as const
                ).map(([field, label, max]) => (
                  <TextField
                    key={field}
                    label={label}
                    maxLength={max}
                    value={draft[field]}
                    disabled={disabled || busy || conflict}
                    onChange={(event) =>
                      setDraft({ ...draft, [field]: event.target.value })
                    }
                  />
                ))}
              </div>
              {areaEditor('GALLERY', 'Galeri website', draft)}
            </>
          )}
          <Button
            disabled={
              disabled ||
              busy ||
              conflict ||
              !dirty ||
              draft.rows.some(({ alt }) => !alt.trim())
            }
            onClick={() => void save(draft)}
          >
            Simpan dan tampilkan
          </Button>
        </>
      )}
    </div>
  );
}
