'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';

import {
  assignProductCategory,
  bulkAssignProductCategory,
  getCategories,
  getSubcategories,
  getUncategorizedProducts
} from '../../../lib/api';
import type { Category, Product, Subcategory } from '../../../lib/types';

export default function UncategorizedProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [subcategories, setSubcategories] = useState<Subcategory[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkCategoryId, setBulkCategoryId] = useState<string>('all');
  const [bulkSubcategoryId, setBulkSubcategoryId] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const [items, cats, subs] = await Promise.all([getUncategorizedProducts(), getCategories(), getSubcategories()]);
      setProducts(items);
      setCategories(cats);
      setSubcategories(subs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar productos sin categoría');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const visibleSubcategories = useMemo(() => {
    if (bulkCategoryId === 'all') return subcategories;
    return subcategories.filter((s) => s.category_id === Number(bulkCategoryId));
  }, [subcategories, bulkCategoryId]);

  const toggleSelect = (productId: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  };

  const onBulkAssign = async () => {
    if (selected.size === 0) return;
    try {
      setSaving(true);
      setNotice(null);
      await bulkAssignProductCategory({
        product_ids: [...selected],
        category_id: bulkCategoryId === 'all' ? null : Number(bulkCategoryId),
        subcategory_id: bulkSubcategoryId === 'all' ? null : Number(bulkSubcategoryId)
      });
      setNotice(`Asignados ${selected.size} productos`);
      setSelected(new Set());
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo asignar en lote');
    } finally {
      setSaving(false);
    }
  };

  const onApplySuggestion = async (product: Product) => {
    if (!product.suggested_category_id || (product.suggestion_confidence ?? 0) <= 0.6) return;
    try {
      setSaving(true);
      setNotice(null);
      await assignProductCategory(product.id, {
        category_id: product.suggested_category_id,
        subcategory_id: product.suggested_subcategory_id ?? null
      });
      setNotice(`Asignado: ${product.name}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo aplicar sugerencia');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="card">
        <h2>Uncategorized products</h2>
        <p className="muted">Asignación rápida por categoría/subcategoría con sugerencias automáticas visibles.</p>
        <p>
          <Link href="/products">Volver a productos</Link>
        </p>
      </div>

      <div className="card">
        <h3>Bulk assign</h3>
        <div className="mt-2 grid gap-2 md:grid-cols-[1fr_1fr_auto]">
          <select
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={bulkCategoryId}
            onChange={(e) => {
              setBulkCategoryId(e.target.value);
              setBulkSubcategoryId('all');
            }}
          >
            <option value="all">Categoría...</option>
            {categories.map((category) => (
              <option key={category.id} value={String(category.id)}>
                {category.name}
              </option>
            ))}
          </select>
          <select
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={bulkSubcategoryId}
            onChange={(e) => setBulkSubcategoryId(e.target.value)}
          >
            <option value="all">Subcategoría (opcional)</option>
            {visibleSubcategories.map((subcategory) => (
              <option key={subcategory.id} value={String(subcategory.id)}>
                {subcategory.name}
              </option>
            ))}
          </select>
          <button type="button" onClick={onBulkAssign} disabled={saving || selected.size === 0 || bulkCategoryId === 'all'}>
            {saving ? 'Asignando...' : `Asignar ${selected.size}`}
          </button>
        </div>
      </div>

      {loading ? <p className="muted">Cargando...</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="success">{notice}</p> : null}

      {!loading && products.length === 0 ? (
        <article className="card">
          <p className="muted">No hay productos sin categoría.</p>
        </article>
      ) : null}

      {!loading && products.length > 0 ? (
        <div className="space-y-2">
          {products.map((product) => {
            const confidence = product.suggestion_confidence ?? 0;
            const canApply = !!product.suggested_category_id && confidence > 0.6;
            return (
              <article key={product.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <input type="checkbox" checked={selected.has(product.id)} onChange={() => toggleSelect(product.id)} className="mt-1" />
                    <div>
                      <Link href={`/products/${product.id}`} className="text-base font-semibold no-underline hover:underline">
                        {product.name}
                      </Link>
                      <p className="text-sm text-slate-500">Gasto: {product.total_spend.toFixed(2)} €</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xs uppercase tracking-wide text-slate-500">Sugerencia</p>
                    <p className="text-sm font-semibold text-slate-800">
                      {product.suggested_category_name ?? 'Sin sugerencia'}
                      {product.suggested_subcategory_name ? ` / ${product.suggested_subcategory_name}` : ''}
                    </p>
                    <p className="text-xs text-slate-500">conf: {(confidence * 100).toFixed(0)}%</p>
                  </div>
                </div>
                <div className="mt-3">
                  <button type="button" onClick={() => void onApplySuggestion(product)} disabled={!canApply || saving}>
                    Aplicar sugerencia
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
