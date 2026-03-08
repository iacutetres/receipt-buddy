'use client';

import { useEffect, useState } from 'react';

import { getCategorizationRules, resetCategoryCatalog } from '../../lib/api';
import type { CategorizationRule, CategoryCatalogResetResponse } from '../../lib/types';

export default function AutoCategoriesPage() {
  const [rules, setRules] = useState<CategorizationRule[]>([]);
  const [loading, setLoading] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetSummary, setResetSummary] = useState<CategoryCatalogResetResponse | null>(null);

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      setRules(await getCategorizationRules());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar las reglas');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const onResetCatalog = async () => {
    const accepted = window.confirm(
      'Esto quitará todas las categorías/subcategorías actuales y recreará el catálogo inicial. ¿Continuar?'
    );
    if (!accepted) return;
    try {
      setResetting(true);
      setError(null);
      const response = await resetCategoryCatalog();
      setResetSummary(response);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo resetear el catálogo');
    } finally {
      setResetting(false);
    }
  };

  return (
    <section className="card">
      <h2>Auto-categories</h2>
      <p className="muted">Reglas de autocategorización por keywords para productos.</p>
      <div className="actions-row mt-3">
        <button type="button" className="danger-btn" onClick={onResetCatalog} disabled={resetting || loading}>
          {resetting ? 'Reseteando...' : 'Reset categorías (recrear seed)'}
        </button>
      </div>

      {resetSummary ? (
        <div className="panel mt-3">
          <p className="success">Catálogo recreado y recategorización ejecutada</p>
          <p>
            Categorías: {resetSummary.categories_before} {'->'} {resetSummary.categories_after}
          </p>
          <p>
            Subcategorías: {resetSummary.subcategories_before} {'->'} {resetSummary.subcategories_after}
          </p>
          <p>Productos desasignados al iniciar reset: {resetSummary.products_reset}</p>
          <p>Productos totales: {resetSummary.products_total}</p>
          <p>Productos recategorizados automáticamente: {resetSummary.products_recategorized}</p>
          <p>Productos sin categoría tras reset: {resetSummary.products_uncategorized_after}</p>
        </div>
      ) : null}

      {loading ? <p className="muted">Cargando reglas...</p> : null}
      {error ? <p className="error">{error}</p> : null}

      {!loading && !error ? (
        <>
          {rules.length === 0 ? (
            <p className="muted mt-2">No hay reglas configuradas.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Categoría</th>
                  <th>Subcategoría</th>
                  <th>Palabras clave</th>
                  <th>Confianza</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule, idx) => (
                  <tr key={`${rule.category_name}-${rule.subcategory_name ?? 'none'}-${idx}`}>
                    <td>{rule.category_name}</td>
                    <td>{rule.subcategory_name ?? '-'}</td>
                    <td>{rule.keywords.join(', ')}</td>
                    <td>{Math.round(rule.confidence * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      ) : null}
    </section>
  );
}
