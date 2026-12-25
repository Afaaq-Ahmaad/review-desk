import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import { TopBar } from '@/ui/TopBar';
import { currentReviewer } from '@/server/http';
import './globals.css';

// Atkinson Hyperlegible is drawn so that 0 and O, 1 and l, 5 and S cannot be confused, which is
// most of the work here.
const text = localFont({ src: './fonts/next-latin.woff2', variable: '--font-next', weight: '200 800' });
const data = localFont({ src: './fonts/mono-latin.woff2', variable: '--font-mono', weight: '200 800' });

export const metadata: Metadata = {
  title: { default: 'Queue · review-desk', template: '%s · review-desk' },
  description: 'Correct what a document-reading system was unsure about.',
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#181b1f' },
  ],
};

// Runs before the first paint, so that a chosen theme does not flash in the other one.
const applyTheme = `try{const t=localStorage.getItem('review-desk:theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch{}`;

export default async function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${text.variable} ${data.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: applyTheme }} />
      </head>
      <body>
        <TopBar reviewer={await currentReviewer()} />
        {children}
      </body>
    </html>
  );
}
