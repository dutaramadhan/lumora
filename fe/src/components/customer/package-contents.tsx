import type { PackageSnapshot } from '../../lib/api/public-catalog';

export function PackageContents({ offer }: { offer: PackageSnapshot }) {
  return (
    <div className="mt-4 rounded-control bg-surface-soft p-4 text-sm wrap-anywhere">
      <p className="m-0 font-semibold">{offer.name}</p>
      {offer.description ? (
        <p className="mt-2 mb-0 whitespace-pre-wrap text-text-muted">
          {offer.description}
        </p>
      ) : (
        <ul className="mt-1 mb-0 space-y-1 pl-5">
          {offer.items.map(({ name, quantity }, index) => (
            <li key={index}>
              {quantity} × {name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
