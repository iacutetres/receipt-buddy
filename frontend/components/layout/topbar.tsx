'use client';

import { Menu } from 'lucide-react';

import { Button } from '../ui/button';

type TopbarProps = {
  onOpenMobileNav: () => void;
};

export function Topbar({ onOpenMobileNav }: TopbarProps) {
  return (
    <header className="sticky top-0 z-20 border-b border-border/80 bg-background/90 backdrop-blur-sm md:hidden">
      <div className="container flex h-14 items-center">
        <Button variant="outline" size="icon" className="md:hidden" onClick={onOpenMobileNav}>
          <Menu className="size-4" />
          <span className="sr-only">Open sidebar</span>
        </Button>
      </div>
    </header>
  );
}
