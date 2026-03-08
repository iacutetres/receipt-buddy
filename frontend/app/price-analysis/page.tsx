import Link from 'next/link';

export default function PriceAnalysisPage() {
  return (
    <section className="card">
      <h2>Price Analysis</h2>
      <p className="muted">Análisis histórico de precios por producto y tienda.</p>
      <p className="muted">Puedes acceder al historial desde cada producto.</p>
      <p>
        <Link href="/products">Ver productos</Link>
      </p>
    </section>
  );
}
