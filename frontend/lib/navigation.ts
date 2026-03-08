import type { LucideIcon } from 'lucide-react';
import {
  BarChart3,
  Boxes,
  FileText,
  Import,
  LayoutDashboard,
  LineChart,
  Tags,
  SlidersHorizontal,
} from 'lucide-react';

export type NavItem = {
  title: string;
  href: string;
  icon: LucideIcon;
};

export type NavSection = {
  title: string;
  items: NavItem[];
};

export const navigationSections: NavSection[] = [
  {
    title: 'Main',
    items: [
      { title: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
      { title: 'Category dashboard', href: '/category-dashboard', icon: BarChart3 },
      { title: 'Insights', href: '/insights', icon: BarChart3 },
      { title: 'Products', href: '/products', icon: Boxes },
      { title: 'Uncategorized', href: '/products/uncategorized', icon: Boxes },
      { title: 'Price analysis', href: '/price-analysis', icon: LineChart },
      { title: 'Receipts', href: '/receipts', icon: FileText },
    ],
  },
  {
    title: 'Settings',
    items: [
      { title: 'Sources', href: '/sources', icon: Import },
      { title: 'Auto-categories', href: '/auto-categories', icon: Tags },
      { title: 'Patterns', href: '/patterns', icon: SlidersHorizontal },
    ],
  },
];
