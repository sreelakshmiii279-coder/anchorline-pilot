import { Fraunces, Inter, JetBrains_Mono } from 'next/font/google';
import Nav from './Nav';
import './globals.css';

const display = Fraunces({ subsets: ['latin'], variable: '--font-display', display: 'swap', axes: ['opsz'] });
const body = Inter({ subsets: ['latin'], variable: '--font-body', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const metadata = {
  title: 'Anchorline Capital · News-Driven Pilot',
  description: 'A paper-trading pilot: every trade comes from a news event, with its reason and link.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>
        <header className="nav">
          <div className="wrap">
            <a href="/" className="brand" aria-label="Anchorline Capital, home">
              <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><circle cx="16" cy="16" r="15" fill="var(--brass)" /><path d="M16 7v16M11 11h10M9 18c0 4 3.2 6 7 6s7-2 7-6" fill="none" stroke="var(--navy)" strokeWidth="2.4" strokeLinecap="round" /><circle cx="16" cy="7.5" r="2" fill="none" stroke="var(--navy)" strokeWidth="2" /></svg>
              <span><b>Anchorline Capital</b><small>News-driven pilot · paper account</small></span>
            </a>
            <Nav />
          </div>
        </header>
        <main>{children}</main>
        <footer><div className="wrap">
          <span>Paper trading: pretend money at real US prices (Alpaca paper account). A learning exercise, not investment advice.</span>
          <span>Times in US Eastern (ET), with India time (IST) where it helps.</span>
        </div></footer>
      </body>
    </html>
  );
}
