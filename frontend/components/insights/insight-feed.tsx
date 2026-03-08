import type { InsightItem } from '../../lib/insights';
import { InsightCardFromItem, InsightEmptyState } from './insight-card';

export function InsightFeed({ insights }: { insights: InsightItem[] }) {
  if (insights.length === 0) {
    return <InsightEmptyState />;
  }

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {insights.map((insight) => (
        <InsightCardFromItem key={insight.id} insight={insight} />
      ))}
    </div>
  );
}
