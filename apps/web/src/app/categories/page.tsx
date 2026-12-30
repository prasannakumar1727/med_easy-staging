'use client';
import Link from 'next/link';
import { useApi } from '@/lib/hooks';
import { CategoryIcon } from '@/components/icons/MedIcons';
import { ErrorBanner } from '@/components/common/MedUi';

interface Category {
  id: string;
  name: string;
  medicineCount: number;
}

export default function CategoriesPage() {
  const categories = useApi<Category[]>('/catalogue/categories');

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-headings text-2xl font-bold text-ink">All Categories</h1>
          <p className="mt-1 text-sm text-inksoft">
            Browse verified medicines grouped by therapeutic category.
          </p>
        </div>
        <Link href="/" className="text-xs font-semibold text-primary hover:underline">
          Back to store
        </Link>
      </div>

      <ErrorBanner message={categories.error?.message} />

      {categories.loading ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="h-20 animate-pulse rounded-2xl border border-border bg-white" />
          ))}
        </div>
      ) : (categories.data ?? []).length === 0 ? (
        <div className="rounded-2xl border border-border bg-white p-8 text-center text-sm text-inksoft">
          No categories available right now.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
          {(categories.data ?? []).map((cat) => {
            const label = cat.name.replace(/^DEMO Synthetic\s+/i, '');
            return (
              <Link
                key={cat.id}
                href={`/?category=${encodeURIComponent(cat.id)}#catalogue`}
                className="flex items-center gap-3 rounded-2xl border border-border bg-white p-4 text-left transition-colors hover:border-primary"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
                  <CategoryIcon slug={label} size={20} />
                </div>
                <div className="min-w-0">
                  <span className="block truncate text-sm font-bold text-ink">{label}</span>
                  <span className="block text-xs text-inksoft tabular-nums">
                    {cat.medicineCount} {cat.medicineCount === 1 ? 'medicine' : 'medicines'}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
