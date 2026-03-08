'use client';

import Link from 'next/link';

export default function SettingsPage() {
  return (
    <section className="space-y-4">
      <article className="card">
        <h2>Settings</h2>
        <p className="muted">Grupo de configuración con accesos fijos en sidebar.</p>
      </article>

      <article className="card">
        <h3 className="text-lg font-semibold">Accesos</h3>
        <p className="muted">El umbral de coincidencia se gestiona en Sources. La configuración de parsing se gestiona en Patterns.</p>
        <div className="mt-2 flex flex-wrap gap-3">
          <Link href="/sources">Abrir Sources</Link>
          <Link href="/patterns">Abrir Patterns</Link>
        </div>
      </article>
    </section>
  );
}
