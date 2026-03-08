'use client';

import { useEffect, useState } from 'react';

import { deletePattern, getPatterns, previewPatternParse, savePattern } from '../../lib/api';
import type { ParsePreviewResponse, StorePattern } from '../../lib/types';

export default function PatternsPage() {
  const [patterns, setPatterns] = useState<StorePattern[]>([]);
  const [storeName, setStoreName] = useState('');
  const [startMarker, setStartMarker] = useState('');
  const [endMarker, setEndMarker] = useState('');
  const [previewFile, setPreviewFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ParsePreviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPatterns = async () => {
    try {
      setError(null);
      setPatterns(await getPatterns());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron cargar los patrones');
    }
  };

  useEffect(() => {
    void loadPatterns();
  }, []);

  const onSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeName.trim()) return;

    try {
      setLoading(true);
      setError(null);
      await savePattern({
        store_name: storeName.trim(),
        start_marker: startMarker.trim() || undefined,
        end_marker: endMarker.trim() || undefined
      });
      await loadPatterns();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar');
    } finally {
      setLoading(false);
    }
  };

  const onDelete = async (patternId: number) => {
    try {
      setLoading(true);
      setError(null);
      await deletePattern(patternId);
      await loadPatterns();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo borrar');
    } finally {
      setLoading(false);
    }
  };

  const onPreview = async () => {
    if (!previewFile) return;

    try {
      setLoading(true);
      setError(null);
      const data = await previewPatternParse({
        file: previewFile,
        store_name: storeName.trim() || undefined,
        start_marker: startMarker.trim() || undefined,
        end_marker: endMarker.trim() || undefined
      });
      setPreview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo ejecutar preview');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="card">
      <h2>Patterns</h2>
      <p className="muted">Define patrón por supermercado: desde/hasta.</p>

      <form onSubmit={onSave} className="panel">
        <div className="actions-row">
          <input
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
            placeholder="Supermercado (ej: MERCADONA)"
          />
          <input
            value={startMarker}
            onChange={(e) => setStartMarker(e.target.value)}
            placeholder="Start marker (opcional)"
          />
          <input
            value={endMarker}
            onChange={(e) => setEndMarker(e.target.value)}
            placeholder="End marker (opcional)"
          />
          <button type="submit" disabled={loading}>
            Guardar patrón
          </button>
        </div>
      </form>

      <div className="panel">
        <h3 className="no-margin">Preview mock (sin guardar ticket)</h3>
        <div className="actions-row">
          <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setPreviewFile(e.target.files?.[0] ?? null)} />
          <button type="button" onClick={onPreview} disabled={loading || !previewFile}>
            Probar archivo
          </button>
        </div>
        {preview ? (
          <div>
            <p className="no-margin">
              Store: {preview.store_name ?? 'N/D'} | Fecha: {preview.purchase_date ?? 'N/D'} | Total:{' '}
              {preview.total_amount ?? 'N/D'} {preview.currency}
            </p>
            <p className="no-margin muted">
              Aplicado: desde "{preview.applied_start_marker ?? '-'}" hasta "{preview.applied_end_marker ?? '-'}"
            </p>
            <p className="no-margin muted">
              Patrón usado:{' '}
              {preview.applied_pattern_store
                ? `${preview.applied_pattern_store} (${preview.applied_pattern_source === 'manual' ? 'manual' : 'guardado'})`
                : 'ninguno'}
            </p>
            <table>
              <thead>
                <tr>
                  <th>Descripción</th>
                  <th>Cantidad</th>
                  <th>P. unitario</th>
                  <th>Importe</th>
                  <th>Raw</th>
                </tr>
              </thead>
              <tbody>
                {preview.items.map((it, idx) => (
                  <tr key={`${idx}-${it.raw_line}`}>
                    <td>{it.description ?? 'N/D'}</td>
                    <td>{it.quantity ?? 'N/D'}</td>
                    <td>{it.unit_price ?? 'N/D'}</td>
                    <td>{it.amount ?? 'N/D'}</td>
                    <td>{it.raw_line}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      <h3>Patrones guardados</h3>
      {patterns.length === 0 ? <p className="muted">No hay patrones aún.</p> : null}
      {patterns.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th>Supermercado</th>
              <th>Desde</th>
              <th>Hasta</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody>
            {patterns.map((p) => (
              <tr key={p.id}>
                <td>{p.store_name}</td>
                <td>{p.start_marker ?? '-'}</td>
                <td>{p.end_marker ?? '-'}</td>
                <td>
                  <button type="button" className="danger-btn" onClick={() => void onDelete(p.id)} disabled={loading}>
                    Borrar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      {error ? <p className="error">{error}</p> : null}
    </section>
  );
}
