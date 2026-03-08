'use client';

import { useEffect, useMemo, useState } from 'react';

import { assignItemProduct, createProduct, getProducts, getUnmatchedItems } from '../../lib/api';
import type { Product, UnmatchedItem } from '../../lib/types';

export default function UnmatchedPage() {
  const [items, setItems] = useState<UnmatchedItem[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [selection, setSelection] = useState<Record<number, string>>({});
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      setError(null);
      const [itemsData, productsData] = await Promise.all([getUnmatchedItems(), getProducts()]);
      setItems(itemsData);
      setProducts(productsData);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando datos');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const filteredItems = useMemo(() => {
    const q = foldText(query);
    if (!q) return items;
    return items.filter((item) => {
      const desc = foldText(item.raw_desc ?? item.description ?? '');
      return desc.includes(q);
    });
  }, [items, query]);

  const assign = async (item: UnmatchedItem) => {
    const value = selection[item.id] || '';
    if (!value) return;

    try {
      let productId: number;
      if (value.startsWith('new:')) {
        const name = value.replace('new:', '').trim();
        if (!name) return;
        const product = await createProduct({ name });
        productId = product.id;
      } else {
        productId = Number(value);
      }

      await assignItemProduct(item.id, productId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error asignando producto');
    }
  };

  return (
    <section className="card">
      <h2>Unmatched items</h2>
      {error ? <p className="error">{error}</p> : null}
      <div className="actions-row" style={{ marginBottom: 12 }}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar por descripción..."
        />
      </div>

      {items.length === 0 ? (
        <p className="muted">No hay items sin asignar.</p>
      ) : filteredItems.length === 0 ? (
        <p className="muted">No hay resultados para tu búsqueda.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Descripción</th>
              <th>Importe</th>
              <th>Tienda</th>
              <th>Fecha</th>
              <th>Assign</th>
            </tr>
          </thead>
          <tbody>
            {filteredItems.map((item) => (
              <tr key={item.id}>
                <td>{item.raw_desc ?? item.description ?? 'N/D'}</td>
                <td>{item.amount ?? 0}</td>
                <td>{item.store ?? 'N/D'}</td>
                <td>{item.date ?? 'N/D'}</td>
                <td>
                  <div className="actions-row">
                    <select
                      value={selection[item.id] ?? ''}
                      onChange={(e) =>
                        setSelection((prev) => ({
                          ...prev,
                          [item.id]: e.target.value
                        }))
                      }
                    >
                      <option value="">Selecciona</option>
                      {products.map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {p.name}
                        </option>
                      ))}
                      <option value={`new:${item.raw_desc ?? item.description ?? ''}`}>
                        Crear nuevo con esta descripción
                      </option>
                    </select>
                    <button type="button" onClick={() => assign(item)}>
                      Assign
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function foldText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}
