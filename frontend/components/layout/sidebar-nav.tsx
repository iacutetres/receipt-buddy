'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import type { NavSection } from '../../lib/navigation';
import { cn } from '../../lib/utils';

type SidebarNavProps = {
  sections: NavSection[];
  collapsed?: boolean;
  onNavigate?: () => void;
};

export function SidebarNav({ sections, collapsed = false, onNavigate }: SidebarNavProps) {
  const pathname = usePathname();

  return (
    <nav className="space-y-4">
      {sections.map((section) => (
        <div key={section.title} className="space-y-1">
          <p className={cn('px-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500', collapsed && 'hidden')}>
            {section.title}
          </p>
          {section.items.map((item) => {
            const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                className={cn(
                  'group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-all',
                  isActive ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  collapsed && 'justify-center px-2'
                )}
                title={collapsed ? item.title : undefined}
              >
                <Icon className="size-4 shrink-0" />
                <span className={cn(collapsed && 'hidden')}>{item.title}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
