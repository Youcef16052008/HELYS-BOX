import { useEffect, useState } from 'react';
import { PackageCheck } from 'lucide-react';
import { apiRequest } from '../api';

interface ArticleRow {
  readonly id: number;
  readonly sku: string;
  readonly name: string;
  readonly category: string;
  readonly unit: string;
  readonly current_qty: number;
  readonly cump_minor: number;
}

export function EconomatView({ propertyId = 1 }: { propertyId?: number }) {
  const [articles, setArticles] = useState<ArticleRow[]>([]);

  useEffect(() => {
    let active = true;
    apiRequest<{ articles: ArticleRow[] }>(`/economat/articles?propertyId=${propertyId}`)
      .then((res) => {
        if (active) setArticles(res.articles);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [propertyId]);

  return (
    <div className="space-y-4" data-testid="economat-view">
      <div
        className="p-4 rounded-2xl border flex items-center justify-between"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        <div className="flex items-center gap-2 font-semibold text-sm">
          <PackageCheck className="w-4 h-4 text-teal-700" />
          Économat CUMP / FEFO &amp; Three-Way Match
        </div>
        <span className="text-xs font-mono-num" style={{ color: 'var(--hc-text-2)' }}>
          {articles.length} articles
        </span>
      </div>

      <div
        className="rounded-xl border overflow-hidden text-xs"
        style={{ background: 'var(--hc-bg-surface)', borderColor: 'var(--hc-border)' }}
      >
        {articles.map((a) => (
          <div
            key={a.id}
            className="px-4 py-2.5 border-b last:border-b-0 flex items-center justify-between"
            style={{ borderColor: 'var(--hc-border)' }}
          >
            <span>{a.name} <span style={{ color: 'var(--hc-text-2)' }}>({a.sku})</span></span>
            <span className="font-mono-num">
              {a.current_qty} {a.unit} · CUMP {(a.cump_minor / 100).toFixed(2)} DA
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
