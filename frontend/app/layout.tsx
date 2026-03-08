import './globals.css';
import type { ReactNode } from 'react';
import { Manrope } from 'next/font/google';

import { AppLayout } from '../components/layout/app-layout';

export const metadata = {
  title: 'Receipt Buddy',
  description: 'Gestor de gastos con OCR de tickets'
};

const manrope = Manrope({
  subsets: ['latin'],
  variable: '--font-sans'
});

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body className={manrope.variable}>
        <AppLayout>{children}</AppLayout>
      </body>
    </html>
  );
}
