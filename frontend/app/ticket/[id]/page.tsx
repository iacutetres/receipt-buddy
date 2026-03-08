'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { getReceiptDetail, getReceiptFileUrl } from '../../../lib/api';
import type { ReceiptDetail } from '../../../lib/types';

export default function TicketDetailPage() {
  const params = useParams<{ id: string }>();
  const receiptId = Number(params.id);

  const [ticket, setTicket] = useState<ReceiptDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    const load = async () => {
      if (!Number.isFinite(receiptId) || receiptId <= 0) {
        setError('ID de ticket inválido');
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError(null);
        setTicket(await getReceiptDetail(receiptId));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo cargar el ticket');
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, [receiptId]);

  return (
    <section className="card">
      <h2>Ticket #{Number.isFinite(receiptId) ? receiptId : 'N/D'}</h2>
      <p>
        <Link href="/dashboard">Volver al dashboard</Link>
      </p>

      {loading ? <p className="muted">Cargando...</p> : null}
      {error ? <p className="error">{error}</p> : null}

      {!loading && ticket ? (
        <>
          <div className="panel">
            <p className="no-margin">
              <strong>Tienda:</strong> {ticket.store ?? 'N/D'}
            </p>
            <p className="no-margin">
              <strong>Fecha:</strong> {ticket.date ?? 'N/D'}
            </p>
            <p className="no-margin">
              <strong>Total:</strong> {ticket.total != null ? `${ticket.total.toFixed(2)} ${ticket.currency ?? ''}` : 'N/D'}
            </p>
            <p className="no-margin">
              <strong>Archivo:</strong> {ticket.filename}
            </p>
            <div className="mt-2">
              <button type="button" onClick={() => setPreviewOpen(true)}>
                Ver archivo
              </button>
            </div>
          </div>

          <h3>Detalle de líneas</h3>
          <table>
            <thead>
              <tr>
                <th>Descripción</th>
                <th>Cantidad</th>
                <th>Unidad</th>
                <th>Umbral</th>
                <th>Score</th>
                <th>P. unitario</th>
                <th>Importe</th>
                <th>Producto</th>
              </tr>
            </thead>
            <tbody>
              {ticket.items.map((item) => (
                <tr key={item.id}>
                  <td>{item.description ?? item.raw_desc ?? item.raw_line}</td>
                  <td>{item.quantity ?? 'N/D'}</td>
                  <td>{item.unit ?? 'N/D'}</td>
                  <td>{item.match_threshold != null ? item.match_threshold.toFixed(2) : '-'}</td>
                  <td>{item.match_score != null ? item.match_score.toFixed(2) : '-'}</td>
                  <td>{item.unit_price != null ? `${item.unit_price.toFixed(2)} €` : 'N/D'}</td>
                  <td>{item.amount != null ? `${item.amount.toFixed(2)} €` : 'N/D'}</td>
                  <td>
                    {item.product_id ? <Link href={`/products/${item.product_id}`}>Ver producto #{item.product_id}</Link> : 'Sin asignar'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      {previewOpen && ticket ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-6xl rounded-lg bg-white p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="no-margin text-lg font-semibold">Vista previa: {ticket.filename}</h3>
              <button type="button" className="danger-btn" onClick={() => setPreviewOpen(false)}>
                Cerrar
              </button>
            </div>
            <div className="h-[78vh] overflow-hidden rounded border border-slate-200 bg-slate-50">
              {ticket.filename.toLowerCase().endsWith('.pdf') ? (
                <iframe title={`preview-${ticket.id}`} src={getReceiptFileUrl(ticket.id)} className="h-full w-full" />
              ) : (
                <img src={getReceiptFileUrl(ticket.id)} alt={ticket.filename} className="h-full w-full object-contain" />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
