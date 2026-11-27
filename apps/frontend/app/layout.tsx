import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'AI Browser Test Runner',
  description: 'AI-driven browser test execution from Markdown scenarios',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="top">
          <Link href="/">AI Browser Test Runner</Link>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
