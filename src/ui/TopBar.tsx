'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Unsent } from '@/desk/Unsent';
import { ReviewerName } from './ReviewerName';
import { ThemeButton } from './ThemeButton';
import styles from './TopBar.module.css';

const PAGES = [
  { href: '/', label: 'Queue' },
  { href: '/corrections', label: 'Corrections' },
  { href: '/import', label: 'Import' },
];

export function TopBar({ reviewer }: { reviewer: string | null }) {
  const pathname = usePathname();
  return (
    <header className={styles.bar}>
      <span className={styles.name}>review-desk</span>
      <nav className={styles.pages} aria-label="Pages">
        {PAGES.map(({ href, label }) => (
          <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <div className={styles.end}>
        <Unsent />
        {reviewer && <ReviewerName key={reviewer} reviewer={reviewer} />}
        <ThemeButton />
      </div>
    </header>
  );
}
