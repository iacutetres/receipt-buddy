'use client';

import { useState, type ReactNode } from 'react';

import { navigationSections } from '../../lib/navigation';
import { Sheet, SheetContent } from '../ui/sheet';
import { Sidebar } from './sidebar';
import { Topbar } from './topbar';

export function AppLayout({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="min-h-screen bg-background">
      <div className="fixed inset-y-0 left-0 z-30 hidden md:block">
        <Sidebar sections={navigationSections} collapsed={collapsed} onToggleCollapse={() => setCollapsed((prev) => !prev)} />
      </div>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent className="p-0 md:hidden">
          <Sidebar
            sections={navigationSections}
            collapsed={false}
            onToggleCollapse={() => undefined}
            className="w-full border-r-0"
            onNavigate={() => setMobileOpen(false)}
          />
        </SheetContent>
      </Sheet>

      <div className={collapsed ? 'md:pl-20' : 'md:pl-72'}>
        <Topbar onOpenMobileNav={() => setMobileOpen(true)} />
        <main className="container py-6">{children}</main>
      </div>
    </div>
  );
}
