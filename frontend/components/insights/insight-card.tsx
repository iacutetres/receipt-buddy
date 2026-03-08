import Link from 'next/link';
import { AlertTriangle, Brain, ChartLine, Coins, ExternalLink, Repeat, Sparkles } from 'lucide-react';

import { InsightType, type InsightItem } from '../../lib/insights';

type InsightCardSeverity = 'success' | 'warning' | 'info' | 'critical';

type InsightCardProps = {
  type: InsightType;
  title: string;
  description: string;
  metric: string;
  severity: InsightCardSeverity;
  link: string;
};

export function InsightCard({ type, title, description, metric, severity, link }: InsightCardProps) {
  const Icon = iconByType(type);
  const tone = toneBySeverity(severity);

  return (
    <article className={`rounded-2xl border p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${tone.card}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className={`rounded-xl p-2 ${tone.iconBg}`}>
            <Icon className={`size-4 ${tone.icon}`} />
          </span>
          <p className="text-xs uppercase tracking-wide text-slate-500">{type}</p>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${tone.badge}`}>{severity}</span>
      </div>
      <h3 className="mt-4 text-3xl font-semibold tracking-tight text-slate-900">{metric}</h3>
      <p className="mt-1 text-sm font-semibold text-slate-900">{title}</p>
      <p className="mt-1 line-clamp-2 text-sm text-slate-600">{description}</p>
      <Link href={link} className="mt-3 inline-flex items-center gap-1 text-sm font-medium no-underline hover:underline">
        Ver detalle
        <ExternalLink className="size-3.5" />
      </Link>
    </article>
  );
}

export function InsightCardFromItem({ insight }: { insight: InsightItem }) {
  return (
    <InsightCard
      type={insight.type}
      title={insight.title}
      description={insight.description}
      metric={insight.metric}
      severity={mapSeverity(insight.severity)}
      link={insight.href}
    />
  );
}

function mapSeverity(severity: InsightItem['severity']): InsightCardSeverity {
  if (severity === 'danger') return 'critical';
  if (severity === 'warning') return 'warning';
  if (severity === 'positive') return 'success';
  return 'info';
}

function iconByType(type: InsightType) {
  switch (type) {
    case InsightType.SPENDING:
      return Coins;
    case InsightType.PRICE:
      return ChartLine;
    case InsightType.HABIT:
      return Repeat;
    case InsightType.SMART:
      return Brain;
    default:
      return Sparkles;
  }
}

function toneBySeverity(severity: InsightCardSeverity) {
  if (severity === 'critical') {
    return {
      card: 'border-rose-300 bg-gradient-to-b from-rose-50 to-white',
      iconBg: 'bg-rose-100',
      icon: 'text-rose-700',
      badge: 'bg-rose-100 text-rose-800'
    };
  }
  if (severity === 'warning') {
    return {
      card: 'border-amber-300 bg-gradient-to-b from-amber-50 to-white',
      iconBg: 'bg-amber-100',
      icon: 'text-amber-700',
      badge: 'bg-amber-100 text-amber-800'
    };
  }
  if (severity === 'success') {
    return {
      card: 'border-emerald-300 bg-gradient-to-b from-emerald-50 to-white',
      iconBg: 'bg-emerald-100',
      icon: 'text-emerald-700',
      badge: 'bg-emerald-100 text-emerald-800'
    };
  }
  return {
    card: 'border-slate-200 bg-gradient-to-b from-slate-50 to-white',
    iconBg: 'bg-slate-100',
    icon: 'text-slate-700',
    badge: 'bg-slate-100 text-slate-700'
  };
}

export function InsightEmptyState() {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
      <AlertTriangle className="mx-auto size-5 text-slate-400" />
      <h3 className="mt-2 text-lg font-semibold text-slate-900">Sin insights todavía</h3>
      <p className="mt-1 text-sm text-slate-600">Importa más tickets para que podamos detectar tendencias y patrones.</p>
    </article>
  );
}
