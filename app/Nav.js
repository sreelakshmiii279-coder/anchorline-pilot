'use client';
import { usePathname } from 'next/navigation';

const LINKS = [['/', 'Summary', 'Mr Anand'], ['/karthik', 'Investment desk', 'Karthik'], ['/family/F07', 'Family view', 'Clients']];

export default function Nav() {
  const path = usePathname() || '/';
  const on = (href) => (href === '/' ? path === '/' : path.startsWith(href.split('/').slice(0, 2).join('/')));
  return (
    <nav aria-label="Views">
      {LINKS.map(([href, label, who]) => (
        <a key={href} href={href} className={on(href) ? 'on' : undefined} aria-current={on(href) ? 'page' : undefined}>
          {label}<small>{who}</small>
        </a>
      ))}
    </nav>
  );
}
