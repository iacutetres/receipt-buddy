export enum InsightType {
  SPENDING = 'spending',
  PRICE = 'price',
  HABIT = 'habit',
  SMART = 'smart'
}

export type InsightItem = {
  id: string;
  type: InsightType;
  title: string;
  metric: string;
  description: string;
  href: string;
  severity?: 'default' | 'positive' | 'warning' | 'danger';
};
