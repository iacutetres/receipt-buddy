'use client';

import { PanelLeftClose, PanelLeftOpen, Receipt } from 'lucide-react';

import type { NavSection } from '../../lib/navigation';
import { cn } from '../../lib/utils';
import { Button } from '../ui/button';
import { SidebarNav } from './sidebar-nav';

type SidebarProps = {
  sections: NavSection[];
  collapsed: boolean;
  onToggleCollapse: () => void;
  className?: string;
  onNavigate?: () => void;
};

export function Sidebar({ sections, collapsed, onToggleCollapse, className, onNavigate }: SidebarProps) {
  return (
    <aside
      className={cn(
        'flex h-full flex-col border-r border-border bg-card/90 px-3 py-4 backdrop-blur-sm transition-all duration-300',
        collapsed ? 'w-20' : 'w-72',
        className
      )}
    >
      <div className={cn('mb-6 flex items-center', collapsed ? 'justify-center' : 'justify-between')}>
        <div className={cn('flex items-center gap-2', collapsed && 'justify-center')}>
          <div className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground">
            <Receipt className="size-4" />
          </div>
          <div className={cn(collapsed && 'hidden')}>
            <p className="text-sm font-semibold">Receipt Buddy</p>
            <p className="text-xs text-muted-foreground">Analytics</p>
          </div>
        </div>

        <Button
          variant="ghost"
          size="icon"
          className={cn('hidden md:inline-flex', collapsed && 'hidden')}
          onClick={onToggleCollapse}
        >
          <PanelLeftClose className="size-4" />
          <span className="sr-only">Collapse sidebar</span>
        </Button>

        {collapsed ? (
          <Button variant="ghost" size="icon" className="hidden md:inline-flex" onClick={onToggleCollapse}>
            <PanelLeftOpen className="size-4" />
            <span className="sr-only">Expand sidebar</span>
          </Button>
        ) : null}
      </div>

      <SidebarNav sections={sections} collapsed={collapsed} onNavigate={onNavigate} />
    </aside>
  );
}
